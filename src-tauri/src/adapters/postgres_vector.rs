// pgvector's network format uses big-endian integers and IEEE floats.
// The server's input function validates typmods and input syntax on writes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum VectorKind {
    Dense,
    Half,
    Sparse,
}

impl VectorKind {
    pub(super) fn from_name(name: &str) -> Option<Self> {
        match name {
            "vector" => Some(Self::Dense),
            "halfvec" => Some(Self::Half),
            "sparsevec" => Some(Self::Sparse),
            _ => None,
        }
    }
}

type WireResult<T> = Result<T, &'static str>;

// Accept only the type declaration produced by format_type: an optional
// quoted schema, a known name, an optional dimension, and an array suffix.
pub(crate) fn declaration(raw: &str) -> Option<&str> {
    let raw = raw.trim();
    let mut base = raw.strip_suffix("[]").unwrap_or(raw);
    if let Some(args) = base.strip_suffix(')') {
        let (name, dims) = args.rsplit_once('(')?;
        if dims.is_empty() || !dims.bytes().all(|ch| ch.is_ascii_digit()) {
            return None;
        }
        base = name;
    }
    let name = if let Some((schema, name)) = base.rsplit_once('.') {
        if let Some(quoted) = schema.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
            if quoted.is_empty()
                || quoted.replace("\"\"", "").contains('"')
                || quoted.contains('\0')
            {
                return None;
            }
        } else if schema.is_empty()
            || !schema
                .chars()
                .all(|c| c == '_' || c == '$' || c.is_alphanumeric())
        {
            return None;
        }
        name
    } else {
        base
    };
    VectorKind::from_name(
        name.strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .unwrap_or(name),
    )?;
    Some(raw)
}

fn take<'a>(bytes: &mut &'a [u8], count: usize) -> WireResult<&'a [u8]> {
    let (value, tail) = bytes.split_at_checked(count).ok_or(crate::i18n::tr!("向量数据不完整"))?;
    *bytes = tail;
    Ok(value)
}

fn input_i32(bytes: &mut &[u8]) -> WireResult<i32> {
    Ok(i32::from_be_bytes(take(bytes, 4)?.try_into().unwrap()))
}

fn output_float(value: f32) -> WireResult<String> {
    if !value.is_finite() {
        return Err(crate::i18n::tr!("向量元素不是有限数值"));
    }
    Ok(value.to_string())
}

fn from_half(bits: u16) -> f32 {
    let exponent = (bits >> 10) & 31;
    let mantissa = f32::from(bits & 1023);
    let magnitude = match exponent {
        0 => mantissa * 2f32.powi(-24),
        31 => f32::NAN,
        _ => (1024.0 + mantissa) * 2f32.powi(i32::from(exponent) - 25),
    };
    if bits & 0x8000 == 0 {
        magnitude
    } else {
        -magnitude
    }
}

fn scalar(kind: VectorKind, mut bytes: &[u8]) -> WireResult<String> {
    if kind == VectorKind::Sparse {
        let dims = input_i32(&mut bytes)?;
        let count = usize::try_from(input_i32(&mut bytes)?).map_err(|_| crate::i18n::tr!("稀疏向量非零项数无效"))?;
        if dims <= 0
            || count > dims as usize
            || input_i32(&mut bytes)? != 0
            || bytes.len() % 8 != 0
            || count != bytes.len() / 8
        {
            return Err(crate::i18n::tr!("稀疏向量头或长度无效"));
        }
        let (mut indices, mut values) = bytes.split_at(count * 4);
        let mut items = Vec::with_capacity(count);
        let mut prev = -1;
        for _ in 0..count {
            let index = input_i32(&mut indices)?;
            let value = f32::from_bits(input_i32(&mut values)? as u32);
            if index <= prev || index >= dims || value == 0.0 {
                return Err(crate::i18n::tr!("稀疏向量索引或数值无效"));
            }
            prev = index;
            items.push(format!("{}:{}", index + 1, output_float(value)?));
        }
        return Ok(format!("{{{}}}/{}", items.join(","), dims));
    }

    let dims = i16::from_be_bytes(take(&mut bytes, 2)?.try_into().unwrap());
    let stride = if kind == VectorKind::Dense { 4 } else { 2 };
    if dims <= 0 || take(&mut bytes, 2)? != [0, 0] || bytes.len() != dims as usize * stride {
        return Err(crate::i18n::tr!("向量维数、保留位或长度无效"));
    }
    let mut values = Vec::with_capacity(dims as usize);
    for part in bytes.chunks_exact(stride) {
        let value = if kind == VectorKind::Dense {
            f32::from_be_bytes(part.try_into().unwrap())
        } else {
            from_half(u16::from_be_bytes(part.try_into().unwrap()))
        };
        values.push(output_float(value)?);
    }
    Ok(format!("[{}]", values.join(",")))
}

// Produce an actual PostgreSQL array literal including NULL elements, nested
// dimensions and non-default lower bounds. JSON arrays lose those distinctions.
fn array_items(
    kind: VectorKind,
    dimensions: &[usize],
    bytes: &mut &[u8],
    output: &mut String,
) -> WireResult<()> {
    output.push('{');
    for i in 0..dimensions[0] {
        if i > 0 {
            output.push(',');
        }
        if dimensions.len() > 1 {
            array_items(kind, &dimensions[1..], bytes, output)?;
        } else {
            let length = input_i32(bytes)?;
            if length == -1 {
                output.push_str("NULL");
            } else {
                let count = usize::try_from(length).map_err(|_| crate::i18n::tr!("数组元素长度无效"))?;
                output.push('"');
                output.push_str(&scalar(kind, take(bytes, count)?)?);
                output.push('"');
            }
        }
    }
    output.push('}');
    Ok(())
}

fn array(kind: VectorKind, mut bytes: &[u8], element_oid: u32) -> WireResult<String> {
    let rank = input_i32(&mut bytes)?;
    let flags = input_i32(&mut bytes)?;
    let oid = input_i32(&mut bytes)? as u32;
    if !(0..=6).contains(&rank) || !(0..=1).contains(&flags) || oid != element_oid {
        return Err(crate::i18n::tr!("向量数组头无效"));
    }
    if rank == 0 {
        return if bytes.is_empty() {
            Ok("{}".into())
        } else {
            Err(crate::i18n::tr!("空数组包含额外字节"))
        };
    }
    let mut dimensions = Vec::new();
    let mut count = 1usize;
    let mut bounds = String::new();
    let mut custom_bounds = false;
    for _ in 0..rank {
        let length = input_i32(&mut bytes)?;
        let lower = input_i32(&mut bytes)?;
        if length <= 0 {
            return Err(crate::i18n::tr!("数组维度无效"));
        }
        let upper = lower.checked_add(length - 1).ok_or(crate::i18n::tr!("数组下标溢出"))?;
        count = count.checked_mul(length as usize).ok_or(crate::i18n::tr!("数组大小溢出"))?;
        dimensions.push(length as usize);
        custom_bounds |= lower != 1;
        bounds.push_str(&format!("[{lower}:{upper}]"));
    }
    if count > bytes.len() / 4 {
        return Err(crate::i18n::tr!("数组元素数量与长度不符"));
    }
    let mut output = if custom_bounds {
        bounds + "="
    } else {
        String::new()
    };
    array_items(kind, &dimensions, &mut bytes, &mut output)?;
    if !bytes.is_empty() {
        return Err(crate::i18n::tr!("向量数组包含额外字节"));
    }
    Ok(output)
}

pub(super) fn decode(
    kind: VectorKind,
    bytes: &[u8],
    binary: bool,
    array_oid: Option<u32>,
) -> WireResult<String> {
    if !binary {
        return std::str::from_utf8(bytes)
            .map(str::to_owned)
            .map_err(|_| crate::i18n::tr!("向量文本编码无效"));
    }
    match array_oid {
        Some(oid) => array(kind, bytes, oid),
        None => scalar(kind, bytes),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dense_half_and_sparse_are_lossless() {
        let mut dense = vec![3, 0, 0, 0];
        for _ in 0..768 {
            dense.extend(0.125f32.to_be_bytes());
        }
        assert_eq!(
            scalar(VectorKind::Dense, &dense)
                .unwrap()
                .split(',')
                .count(),
            768
        );
        assert!(scalar(VectorKind::Dense, &dense[..dense.len() - 1]).is_err());
        assert_eq!(
            scalar(VectorKind::Half, &[0, 3, 0, 0, 0xbc, 0, 0, 1, 0x7b, 0xff]).unwrap(),
            "[-1,0.000000059604645,65504]"
        );
        assert!(scalar(VectorKind::Half, &[0, 1, 0, 0, 0x7c, 0]).is_err());
        let sparse: Vec<u8> = [
            5i32,
            2,
            0,
            0,
            3,
            1.5f32.to_bits() as i32,
            (-2f32).to_bits() as i32,
        ]
        .into_iter()
        .flat_map(i32::to_be_bytes)
        .collect();
        assert_eq!(
            scalar(VectorKind::Sparse, &sparse).unwrap(),
            "{1:1.5,4:-2}/5"
        );
    }

    #[test]
    fn array_retains_lower_bounds_nested_shape_and_nulls() {
        let mut input: Vec<u8> = [2i32, 1, 123, 1, 0, 2, -1, 6]
            .into_iter()
            .flat_map(i32::to_be_bytes)
            .collect();
        input.extend([0, 1, 0, 0, 0x3c, 0]);
        input.extend((-1i32).to_be_bytes());
        assert_eq!(
            array(VectorKind::Half, &input, 123).unwrap(),
            r#"[0:0][-1:0]={{"[1]",NULL}}"#
        );
        assert!(array(VectorKind::Half, &input, 42).is_err());
        assert!(array(VectorKind::Half, &input[..input.len() - 1], 123).is_err());
    }
}
