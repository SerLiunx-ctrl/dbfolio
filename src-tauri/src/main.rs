// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(all(not(debug_assertions), not(feature = "custom-protocol")))]
compile_error!(
    "分发构建必须启用 custom-protocol 外置资源模式，请使用 npm run app:build 或 app:build:fast。"
);

fn main() {
    let args: Vec<_> = std::env::args_os().collect();
    let verify_package = args.len() == 5
        && (args[1] == "--verify-portable-update"
            || (cfg!(target_os = "macos") && args[1] == "--verify-macos-update"));
    if verify_package || (args.len() == 4 && args[1] == "--verify-update-signature") {
        let result = verified_update_payload(
            std::path::Path::new(&args[2]),
            std::path::Path::new(&args[3]),
        ).and_then(|payload| {
            if verify_package {
                let version = args[4].to_str().ok_or("更新包版本无效")?;
                #[cfg(target_os = "macos")]
                if args[1] == "--verify-macos-update" {
                    return dbfolio_lib::update_package::verify_macos_archive(&payload, version);
                }
                let temporary = tempfile::tempdir().map_err(|error| error.to_string())?;
                // macOS 的系统临时目录可能位于 /var 的路径别名下。
                let staging = temporary.path().canonicalize().map_err(|error| error.to_string())?;
                dbfolio_lib::update_package::extract(&payload, &staging, version)?;
            }
            Ok(())
        });
        if let Err(message) = result {
            eprintln!("{message}");
            std::process::exit(1);
        }
        return;
    }
    if args.len()==3 && (args[1]=="--apply-update" || args[1]=="--recover-update") {
        if let Err(message)=dbfolio_lib::update_package::helper(std::path::Path::new(&args[2]), args[1]=="--recover-update") {
            eprintln!("{message}");
            #[cfg(windows)] unsafe {
                #[link(name="user32")] unsafe extern "system" {fn MessageBoxW(hwnd:*mut std::ffi::c_void,text:*const u16,caption:*const u16,flags:u32)->i32;}
                let text:Vec<u16>=format!("更新未完成：{message}\n\n旧版及恢复材料已保留。请查看更新缓存目录的 error.json 和 journal.json。\n不要手动混用不同版本的 EXE 和 web 目录。").encode_utf16().chain(Some(0)).collect();
                let title:Vec<u16>="DBFolio 更新".encode_utf16().chain(Some(0)).collect();
                MessageBoxW(std::ptr::null_mut(),text.as_ptr(),title.as_ptr(),0x10);
            }
            std::process::exit(1);
        }
        return;
    }
    // 打包检查不启动窗口，也不访问会话、凭据或本地数据库。
    if std::env::args().any(|arg| arg == "--verify-resources") {
        #[cfg(not(feature = "custom-protocol"))]
        {
            eprintln!("开发模式不支持分发资源校验，请使用便携构建。");
            std::process::exit(2);
        }
        #[cfg(feature = "custom-protocol")]
        {
            if let Err(message) = dbfolio_lib::verify_resources() {
                eprintln!("{message}");
                std::process::exit(1);
            }
            return;
        }
    }
    dbfolio_lib::run()
}

/// 发布工具使用客户端的生产公钥验签，无需启动界面。
fn verified_update_payload(
    payload: &std::path::Path,
    signature: &std::path::Path,
) -> Result<Vec<u8>, String> {
    use dbfolio_lib::update_package::{verify_signature, MAX_PACKAGE};
    use std::{fs::File, io::Read, path::Path};

    fn read_bounded(path: &Path, maximum: u64) -> Result<Vec<u8>, String> {
        let mut bytes = Vec::new();
        File::open(path)
            .and_then(|file| file.take(maximum + 1).read_to_end(&mut bytes))
            .map_err(|error| error.to_string())?;
        if bytes.len() as u64 > maximum {
            return Err("更新签名校验输入超限".into());
        }
        Ok(bytes)
    }

    let payload = read_bounded(payload, MAX_PACKAGE)?;
    let signature = read_bounded(signature, 4096)?;
    let signature = std::str::from_utf8(&signature).map_err(|error| error.to_string())?;
    verify_signature(&payload, signature)?;
    Ok(payload)
}
