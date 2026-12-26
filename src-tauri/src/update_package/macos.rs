//! 校验并交换 macOS 应用包，保留同一卷内的原版本。
use super::{err, reject_links, safe_relative, write_json, Result, MAX_EXPANDED, MAX_PACKAGE};
use std::{
    collections::BTreeSet,
    ffi::CString,
    fs,
    io::{self, Cursor, Read},
    os::unix::{ffi::OsStrExt, fs::PermissionsExt},
    path::{Path, PathBuf},
    process::Command,
};

const BUNDLE: &str = "DBFolio.app";
const EXECUTABLE: &str = "Contents/MacOS/dbfolio";
const IDENTIFIER: &str = "com.dbfolio.app";
const MAX_ENTRIES: usize = 10_000;
const RELEASES: &str = "https://github.com/SerLiunx-ctrl/dbfolio/releases/download";

#[cfg(target_arch = "aarch64")]
pub(crate) const TARGET: &str = "darwin-aarch64";
#[cfg(target_arch = "x86_64")]
pub(crate) const TARGET: &str = "darwin-x86_64";

pub(crate) struct Asset {
    pub url: reqwest::Url,
    pub signature: String,
    pub size: u64,
}

/// 仅在发布索引通过签名检查后读取当前架构的资产。
pub(crate) fn asset(raw: &serde_json::Value, target: &str, version: &str) -> Result<Asset> {
    let arch = match target {
        "darwin-aarch64" => "arm64",
        "darwin-x86_64" => "x64",
        _ => return Err(crate::i18n::tr!("当前 Mac 架构不支持在线更新").into()),
    };
    let version = semver::Version::parse(version).map_err(err)?;
    if !version.build.is_empty() {
        return Err(crate::i18n::tr!("更新版本包含不支持的构建标识").into());
    }
    let value = raw["platforms"].get(target).ok_or(
        crate::i18n::tr!("当前更新通道尚未发布适用于这台 Mac 的签名更新包，请从 GitHub Releases 下载并手动更新"),
    )?;
    let expected = format!(
        "{RELEASES}/v{version}/DBFolio_{version}_macos_{arch}_update.app.tar.gz"
    );
    if value["url"].as_str() != Some(expected.as_str()) {
        return Err(crate::i18n::tr!("Mac 更新包的下载地址、版本或架构不匹配").into());
    }
    let signature = value["signature"]
        .as_str()
        .filter(|signature| !signature.is_empty())
        .ok_or(crate::i18n::tr!("Mac 更新包缺少签名"))?;
    let size = value["size"]
        .as_u64()
        .filter(|size| *size > 0 && *size <= MAX_PACKAGE)
        .ok_or(crate::i18n::tr!("Mac 更新包大小无效或超过 256 MiB 限制"))?;
    Ok(Asset {
        url: reqwest::Url::parse(&expected).map_err(err)?,
        signature: signature.to_owned(),
        size,
    })
}

fn app_from_executable(executable: &Path) -> Result<PathBuf> {
    let app = executable
        .ancestors()
        .nth(3)
        .filter(|app| {
            app.extension() == Some(std::ffi::OsStr::new("app"))
                && app.join(EXECUTABLE) == executable
        })
        .ok_or(crate::i18n::tr!("请在本机应用程序目录运行完整的 DBFolio.app 后更新"))?;
    if app
        .components()
        .any(|component| component.as_os_str() == "AppTranslocation")
    {
        return Err(crate::i18n::tr!("请先把 DBFolio.app 移到应用程序目录，再检查更新").into());
    }
    reject_links(executable)?;
    if !app.join("Contents/Info.plist").is_file() {
        return Err(crate::i18n::tr!("当前应用包缺少信息文件，请重新安装 DBFolio").into());
    }
    Ok(app.to_path_buf())
}

pub(crate) fn installed_app() -> Result<PathBuf> {
    app_from_executable(&std::env::current_exe().map_err(err)?)
}

fn extract(bytes: &[u8], staging: &Path) -> Result<()> {
    let decoder = flate2::bufread::GzDecoder::new(Cursor::new(bytes));
    let mut archive = tar::Archive::new(decoder.take(MAX_EXPANDED + 1));
    let mut entries = BTreeSet::new();
    let mut expanded_files = 0u64;
    let mut found_root = false;
    for entry in archive.entries().map_err(err)? {
        let mut entry = entry.map_err(err)?;
        let kind = entry.header().entry_type();
        if !kind.is_dir() && !kind.is_file() {
            return Err(crate::i18n::tr!("Mac 更新包仅允许普通文件和目录").into());
        }
        let path = entry.path_bytes();
        let name = std::str::from_utf8(&path).map_err(err)?;
        let name = if kind.is_dir() {
            name.strip_suffix('/').unwrap_or(name)
        } else {
            name
        };
        // 当前正式包路径为 ASCII。校验大小写别名、隐藏项和路径穿越，
        // 然后在新建的私有目录中创建文件，避免归档覆盖或跟随链接。
        if !name.bytes().all(|byte| (32..127).contains(&byte))
            || !safe_relative(name)
            || !(name == BUNDLE || name.starts_with("DBFolio.app/"))
        {
            return Err(crate::i18n::tr!("Mac 更新包应只包含一个 DBFolio.app 目录").into());
        }
        if entries.len() >= MAX_ENTRIES || !entries.insert(name.to_ascii_lowercase()) {
            return Err(crate::i18n::tr!("Mac 更新包包含重复文件或文件数超限").into());
        }
        let path = staging.join(name);
        if kind.is_dir() {
            if entry.size() != 0 {
                return Err(crate::i18n::tr!("Mac 更新包目录项大小无效").into());
            }
            fs::create_dir_all(&path).map_err(err)?;
            found_root |= name == BUNDLE;
            continue;
        }
        if name == BUNDLE {
            return Err(crate::i18n::tr!("Mac 更新包缺少 DBFolio.app 目录").into());
        }
        expanded_files = expanded_files
            .checked_add(entry.size())
            .filter(|size| *size <= MAX_EXPANDED)
            .ok_or(crate::i18n::tr!("Mac 更新包解压后超过大小限制"))?;
        let executable = entry.header().mode().map_err(err)? & 0o111 != 0;
        fs::create_dir_all(path.parent().ok_or(crate::i18n::tr!("Mac 更新项缺少父目录"))?).map_err(err)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(err)?;
        if io::copy(&mut entry, &mut file).map_err(err)? != entry.size() {
            return Err(crate::i18n::tr!("Mac 更新包文件不完整").into());
        }
        file.set_permissions(fs::Permissions::from_mode(if executable {
            0o755
        } else {
            0o644
        }))
        .map_err(err)?;
    }
    let mut decoder = archive.into_inner();
    io::copy(&mut decoder, &mut io::sink()).map_err(err)?;
    if decoder.limit() == 0 || decoder.into_inner().into_inner().position() != bytes.len() as u64
    {
        return Err(crate::i18n::tr!("Mac 更新包不完整或解压后超过大小限制").into());
    }
    if !found_root {
        return Err(crate::i18n::tr!("Mac 更新包缺少 DBFolio.app 目录").into());
    }
    Ok(())
}

fn validate_macho(executable: &Path, target: &str) -> Result<()> {
    let expected = match target {
        "darwin-aarch64" => 0x0100000cu32,
        "darwin-x86_64" => 0x01000007u32,
        _ => return Err(crate::i18n::tr!("当前 Mac 架构不支持在线更新").into()),
    };
    let mut header = [0u8; 16];
    fs::File::open(executable)
        .and_then(|mut file| file.read_exact(&mut header))
        .map_err(err)?;
    if header[..4] != 0xfeedfacfu32.to_le_bytes()
        || header[4..8] != expected.to_le_bytes()
        || header[12..16] != 2u32.to_le_bytes()
    {
        return Err(crate::i18n::tr!("Mac 更新包的应用程序架构不匹配").into());
    }
    Ok(())
}

fn verify_app(bundle: &Path, version: &str) -> Result<()> {
    let plist = Command::new("/usr/bin/plutil")
        .args(["-convert", "json", "-o", "-"])
        .arg(bundle.join("Contents/Info.plist"))
        .output()
        .map_err(err)?;
    if !plist.status.success() {
        return Err(crate::i18n::tr!("无法读取新版 Mac 应用的信息文件").into());
    }
    let info: serde_json::Value = serde_json::from_slice(&plist.stdout).map_err(err)?;
    if info["CFBundleIdentifier"] != IDENTIFIER
        || info["CFBundleShortVersionString"] != version
        || info["CFBundleExecutable"] != "dbfolio"
    {
        return Err(crate::i18n::tr!("Mac 更新包的应用标识、版本或程序名称不匹配").into());
    }
    let executable = bundle.join(EXECUTABLE);
    validate_macho(&executable, TARGET)?;
    let signed = Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict", "-R"])
        .arg(format!(r#"=identifier "{IDENTIFIER}""#))
        .arg(bundle)
        .output()
        .map_err(err)?;
    if !signed.status.success() {
        return Err(crate::i18n::tr!("新版 Mac 应用的代码签名校验失败").into());
    }
    let verified = Command::new(executable)
        .arg("--verify-resources")
        .current_dir(bundle)
        .status()
        .map_err(err)?;
    if !verified.success() {
        return Err(crate::i18n::tr!("新版 Mac 应用的前端资源校验失败").into());
    }
    Ok(())
}

/// 由分发构建在验签后调用，使用与在线更新相同的暂存和应用校验。
pub fn verify_macos_archive(bytes: &[u8], version: &str) -> Result<()> {
    let staging = tempfile::tempdir().map_err(err)?;
    extract(bytes, staging.path())?;
    verify_app(&staging.path().join(BUNDLE), version)
}

pub(crate) struct StagedApp {
    installed: PathBuf,
    staging: tempfile::TempDir,
}

impl StagedApp {
    pub(crate) fn prepare(bytes: &[u8], version: &str) -> Result<Self> {
        let installed = installed_app()?;
        let parent = installed.parent().ok_or(crate::i18n::tr!("无法确定 Mac 应用目录"))?;
        let staging = tempfile::Builder::new()
            .prefix(".dbfolio-update-")
            .tempdir_in(parent)
            .map_err(|_| crate::i18n::tr!("当前应用目录不可写，请把 DBFolio.app 移到可写目录或手动更新"))?;
        extract(bytes, staging.path())?;
        verify_app(&staging.path().join(BUNDLE), version)?;
        Ok(Self { installed, staging })
    }

    pub(crate) fn install(self, cache: &Path, snapshot: &Path, version: &str) -> Result<()> {
        let previous = self.staging.path().join(BUNDLE);
        let recovery = cache.join("recovery.json");
        write_json(
            &recovery,
            &serde_json::json!({
                "version": version,
                "originalApplication": self.installed,
                "previousApplication": previous,
                "databaseSnapshot": snapshot,
                "note": crate::i18n::tr!("退出应用后可用备份中的完整应用包恢复旧版。恢复前请检查本地数据库兼容性。"),
            }),
        )?;
        let directory = self.staging.keep();
        if let Err(error) = swap(&self.installed, &previous) {
            let _ = fs::remove_file(recovery);
            let _ = fs::remove_dir_all(directory);
            return Err(crate::i18n::fmt!("无法替换 Mac 应用包，原版已保留，可手动更新。{error}", error = error));
        }

        // 使用更新后的程序，不转发旧进程的隔离测试或其他命令行参数。
        let result = Command::new(self.installed.join(EXECUTABLE))
            .current_dir(&self.installed)
            .spawn();
        match result {
            Ok(_) => Ok(()),
            Err(error) => match swap(&self.installed, &previous) {
                Ok(()) => {
                    let _ = fs::remove_file(recovery);
                    let _ = fs::remove_dir_all(directory);
                    Err(crate::i18n::fmt!("新版无法启动，已恢复原版。{error}", error = error))
                }
                Err(rollback) => Err(crate::i18n::fmt!(
                    "新版无法启动，自动恢复失败。原版应用备份位于 {}。{error}，{rollback}",
                    previous.display(), error = error, rollback = rollback
                )),
            },
        }
    }
}

fn swap(installed: &Path, staged: &Path) -> io::Result<()> {
    let installed = CString::new(installed.as_os_str().as_bytes())?;
    let staged = CString::new(staged.as_os_str().as_bytes())?;
    // SAFETY: 两个 C 字符串在调用期间有效。RENAME_SWAP 在同一文件系统
    // 内原子交换路径；权限不足或文件系统不支持时不修改任一目录。
    if unsafe { libc::renamex_np(installed.as_ptr(), staged.as_ptr(), libc::RENAME_SWAP) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    use serde_json::{json, Value};
    use tar::{EntryType, Header};

    fn index(target: &str, name: &str) -> Value {
        json!({
            "platforms": {
                target: {
                    "url": format!("{RELEASES}/v1.0.0-alpha.84/{name}"),
                    "signature": "fixture",
                    "size": 42,
                },
            },
        })
    }

    #[test]
    fn mac_asset_uses_exact_target_version_and_url() {
        let version = "1.0.0-alpha.84";
        let arm = "DBFolio_1.0.0-alpha.84_macos_arm64_update.app.tar.gz";
        let intel = "DBFolio_1.0.0-alpha.84_macos_x64_update.app.tar.gz";
        let mut raw = index("darwin-aarch64", arm);
        assert_eq!(asset(&raw, "darwin-aarch64", version).unwrap().size, 42);
        assert!(asset(&raw, "darwin-x86_64", version)
            .err()
            .unwrap()
            .contains("尚未发布"));
        assert!(asset(&index("darwin-x86_64", intel), "darwin-x86_64", version).is_ok());
        assert!(asset(&index("darwin-x86_64", arm), "darwin-x86_64", version).is_err());
        assert!(asset(&raw, "darwin-aarch64", "1.0.0-alpha.85").is_err());
        raw["platforms"]["darwin-aarch64"]["url"] =
            json!(format!("{RELEASES}/v{version}/{arm}?redirect=1"));
        assert!(asset(&raw, "darwin-aarch64", version).is_err());
        raw = index("darwin-aarch64", arm);
        raw["platforms"]["darwin-aarch64"]["size"] = json!(MAX_PACKAGE + 1);
        assert!(asset(&raw, "darwin-aarch64", version).is_err());
    }

    fn archive(entries: &[(&str, EntryType, &[u8])]) -> Vec<u8> {
        let encoder = GzEncoder::new(Vec::new(), Compression::default());
        let mut writer = tar::Builder::new(encoder);
        for (name, kind, bytes) in entries {
            let mut header = Header::new_gnu();
            // 测试归档需要能构造正常归档作者 API 会拒绝的路径。
            header.as_mut_bytes()[..name.len()].copy_from_slice(name.as_bytes());
            header.set_entry_type(*kind);
            header.set_size(bytes.len() as u64);
            header.set_mode(0o755);
            header.set_cksum();
            writer.append(&header, *bytes).unwrap();
        }
        writer.into_inner().unwrap().finish().unwrap()
    }

    #[test]
    fn archive_stages_one_bundle_without_following_links() {
        let root = tempfile::tempdir().unwrap();
        let bytes = archive(&[
            ("DBFolio.app/", EntryType::Directory, b""),
            ("DBFolio.app/Contents/MacOS/dbfolio", EntryType::Regular, b"binary"),
            ("DBFolio.app/Contents/Info.plist", EntryType::Regular, b"plist"),
        ]);
        extract(&bytes, root.path()).unwrap();
        assert_eq!(
            fs::read(root.path().join(BUNDLE).join(EXECUTABLE)).unwrap(),
            b"binary"
        );

        for entries in [
            vec![("Other.app/file", EntryType::Regular, b"x".as_slice())],
            vec![("DBFolio.app/../outside", EntryType::Regular, b"x".as_slice())],
            vec![("DBFolio.app/symlink", EntryType::Symlink, b"".as_slice())],
            vec![
                ("DBFolio.app/a", EntryType::Regular, b"x".as_slice()),
                ("DBFolio.app/A", EntryType::Regular, b"x".as_slice()),
            ],
            vec![("DBFolio.app/file", EntryType::Regular, b"x".as_slice())],
        ] {
            let staging = tempfile::tempdir().unwrap();
            assert!(extract(&archive(&entries), staging.path()).is_err());
            assert!(!staging.path().parent().unwrap().join("outside").exists());
        }
        let mut trailing = bytes;
        trailing.push(0);
        assert!(extract(&trailing, tempfile::tempdir().unwrap().path()).is_err());
    }

    #[test]
    fn app_layout_and_mach_o_architecture_match() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("Renamed.app");
        let executable = root.join(EXECUTABLE);
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::write(root.join("Contents/Info.plist"), b"info").unwrap();
        let mut header = [0u8; 16];
        header[..4].copy_from_slice(&0xfeedfacfu32.to_le_bytes());
        header[4..8].copy_from_slice(&0x0100000cu32.to_le_bytes());
        header[12..16].copy_from_slice(&2u32.to_le_bytes());
        fs::write(&executable, header).unwrap();
        assert_eq!(app_from_executable(&executable).unwrap(), root);
        assert!(validate_macho(&executable, "darwin-aarch64").is_ok());
        assert!(validate_macho(&executable, "darwin-x86_64").is_err());
        assert!(app_from_executable(&root.join("dbfolio")).is_err());
    }

    #[test]
    #[ignore = "需要 DBFOLIO_TEST_MAC_UPDATE_ARCHIVE 指向当前版本构建的 .app.tar.gz"]
    fn bundled_update_archive_stages_with_valid_code_and_resources() {
        let archive = std::env::var_os("DBFOLIO_TEST_MAC_UPDATE_ARCHIVE").unwrap();
        verify_macos_archive(&fs::read(archive).unwrap(), env!("CARGO_PKG_VERSION")).unwrap();
    }

    #[test]
    fn bundle_exchange_keeps_old_app_and_can_rollback() {
        let root = tempfile::tempdir().unwrap();
        let installed = root.path().join(BUNDLE);
        let staged = root.path().join(".staging").join(BUNDLE);
        fs::create_dir(&installed).unwrap();
        fs::create_dir_all(&staged).unwrap();
        fs::write(installed.join("old"), b"old").unwrap();
        fs::write(staged.join("new"), b"new").unwrap();
        swap(&installed, &staged).unwrap();
        assert!(installed.join("new").is_file());
        assert!(staged.join("old").is_file());
        swap(&installed, &staged).unwrap();
        assert!(installed.join("old").is_file());
        assert!(swap(&installed, &root.path().join("missing")).is_err());
        assert!(installed.join("old").is_file());
    }
}
