import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import subprocess
import tempfile
import zipfile


TARGET = "x86_64-pc-windows-msvc"


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_hashes(directory):
    return {
        file.relative_to(directory).as_posix(): sha256(file)
        for file in sorted(directory.rglob("*"))
        if file.is_file()
    }


def pe_machine(path):
    with path.open("rb") as stream:
        header = stream.read(64)
        if len(header) != 64 or header[:2] != b"MZ":
            raise ValueError(f"文件不是 Windows PE 程序 {path}")
        stream.seek(struct.unpack_from("<I", header, 60)[0])
        signature, machine = struct.unpack("<4sH", stream.read(6))
        if signature != b"PE\0\0":
            raise ValueError(f"文件缺少 PE 签名 {path}")
        return machine


def validate_resources(dist, binary, version):
    manifest = dist / "web-manifest.json"
    contents = manifest.read_bytes()
    index = json.loads(contents)
    if index["version"] != version or "index.html" not in index["files"]:
        raise ValueError("前端资源版本不匹配或缺少入口")
    if any(file.is_symlink() for file in dist.rglob("*")):
        raise ValueError("前端资源不能包含符号链接")
    hashes = file_hashes(dist)
    del hashes["web-manifest.json"]
    if hashes != index["files"] or contents not in binary.read_bytes():
        raise ValueError("程序内嵌资源清单与前端文件不一致")
    return len(hashes)


def create_portable(staging, archive_name, package_name, binary, dist, root, version):
    portable = staging / package_name
    portable.mkdir()
    shutil.copyfile(binary, portable / "DBFolio.exe")
    shutil.copyfile(root / "LICENSE", portable / "LICENSE")
    shutil.copytree(dist, portable / "web")
    (portable / "使用说明.txt").write_text(
        f"DBFolio {version} (release) - Windows x64 便携版\n\n"
        "请完整解压本目录，再运行 DBFolio.exe。web 目录必须和 EXE 放在一起。\n"
        "需要 Microsoft Edge WebView2 Runtime。\n"
        "离线设计文档入口为 web/manual/docs/design.md。\n"
        "配置、历史及会话仍保存在 %APPDATA%\\data-workbench，密码由 Windows 凭据管理器管理。\n"
        "从 Windows 便携版 alpha.101 升级，请先退出旧版及其更新提示，再把新版 ZIP 完整解压到一个新目录。\n"
        "用原 Windows 账户双击新目录中的 DBFolio.exe，可继续使用原来的会话、凭据、SQL 草稿、历史和设置。\n"
        "保留原目录可继续访问其中自己的文件。新版的 EXE 与 web 目录须一起保留。\n\n"
        f"DBFolio {version} - Windows x64 portable\n\n"
        "Extract the complete ZIP to a new folder and run DBFolio.exe. Keep web/ beside the executable.\n"
        "Microsoft Edge WebView2 Runtime is required. See web/manual/README.en.md for the English guide.\n"
        "The app follows the system language. Change it in File > Preferences > Appearance > Language and reopen DBFolio.\n"
        "When upgrading from alpha.101 or RC.1, quit the old app first. Start the new copy under the same Windows account.\n"
        "Connections, preferences, drafts and history remain under %APPDATA%\\data-workbench. Credentials stay in Windows Credential Manager.\n"
        "Use Preferences > Configuration transfer to move settings to another computer. Enter passwords again there.\n"
        "Use Help > Check for updates to download signed updates. Update signatures are separate from Windows code signing.\n",
        encoding="utf-8",
    )
    metadata = {
        "version": version,
        "target": TARGET,
        "profile": "release",
        "kind": "portable",
        "files": file_hashes(portable),
    }
    (portable / "distribution.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    hashes = file_hashes(portable)
    archive = staging / archive_name
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=7) as zip_file:
        for relative in hashes:
            zip_file.write(portable / relative, f"{package_name}/{relative}")
    with zipfile.ZipFile(archive) as zip_file:
        expected = {f"{package_name}/{name}": value for name, value in hashes.items()}
        if zip_file.testzip() is not None or set(zip_file.namelist()) != set(expected):
            raise ValueError("便携 ZIP 文件清单不匹配")
        for name, value in expected.items():
            if hashlib.sha256(zip_file.read(name)).hexdigest() != value:
                raise ValueError(f"便携 ZIP 文件摘要不匹配 {name}")
    return portable, archive, hashes


def validate_installer(setup, dist, binary, staging):
    pe_machine(setup)
    directory = staging / "nsis-extracted"
    command = ["7zz", "x", "-y", f"-o{directory}", str(setup)]
    result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if result.returncode:
        raise ValueError(f"无法解包 NSIS 安装器\n{result.stdout}")
    portable_bytes = binary.read_bytes()
    allowed = {hashlib.sha256(portable_bytes).hexdigest()}
    # Tauri 在打包安装器时仅把这个标记改成 NSIS，便携版保留原值。
    portable_marker = b"__TAURI_BUNDLE_TYPE_VAR_UNK"
    nsis_marker = b"__TAURI_BUNDLE_TYPE_VAR_NSS"
    if portable_bytes.count(portable_marker) == 1:
        nsis_bytes = portable_bytes.replace(portable_marker, nsis_marker, 1)
        allowed.add(hashlib.sha256(nsis_bytes).hexdigest())
    executables = [
        file for file in directory.rglob("*")
        if file.is_file() and file.name.lower() == "dbfolio.exe" and sha256(file) in allowed
    ]
    if len(executables) != 1:
        raise ValueError("NSIS 安装器中未找到与便携包一致的应用程序")
    if file_hashes(executables[0].parent / "web") != file_hashes(dist):
        raise ValueError("NSIS 安装器中的前端资源与便携包不一致")


def publish_local(release, staging, artifacts):
    backup = staging / "previous"
    backup.mkdir()
    saved = []
    installed = []
    try:
        for source in artifacts:
            destination = release / source.name
            if os.path.lexists(destination):
                previous = backup / source.name
                destination.rename(previous)
                saved.append((destination, previous))
            source.rename(destination)
            installed.append((destination, source))
    except BaseException:
        for destination, source in reversed(installed):
            destination.rename(source)
        for destination, previous in reversed(saved):
            previous.rename(destination)
        raise


def main():
    root = Path.cwd()
    version = json.loads((root / "package.json").read_bytes())["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?", version):
        raise ValueError("应用版本格式无效")
    dist = root / "dist"
    build = root / "src-tauri" / "target" / TARGET / "release"
    binary = build / "dbfolio.exe"
    setup_source = build / "bundle" / "nsis" / f"DBFolio_{version}_x64-setup.exe"
    if pe_machine(binary) != 0x8664:
        raise ValueError("应用程序的目标架构不是 Windows x64")
    web_count = validate_resources(dist, binary, version)
    release = root / "release" / version
    release.mkdir(parents=True, exist_ok=True)
    stem = f"DBFolio_{version}_windows_x64"
    with tempfile.TemporaryDirectory(prefix=".windows-staging-", dir=release) as temp:
        staging = Path(temp)
        setup = staging / f"{stem}_setup.exe"
        shutil.copyfile(setup_source, setup)
        validate_installer(setup, dist, binary, staging)
        name = f"{stem}_portable"
        portable, archive, hashes = create_portable(staging, f"{name}.zip", name, binary, dist, root, version)
        setup_checks = staging / f"{stem}_setup_SHA256SUMS.txt"
        setup_checks.write_text(f"{sha256(setup)}  {setup.name}\n", encoding="ascii")
        portable_checks = staging / f"{name}_SHA256SUMS.txt"
        checks = [f"{sha256(archive)}  {archive.name}"]
        checks.extend(f"{value}  {PurePosixPath(portable.name, relative)}" for relative, value in hashes.items())
        portable_checks.write_text("\n".join(checks) + "\n", encoding="utf-8")
        publish_local(release, staging, (setup, portable, archive, setup_checks, portable_checks))
    print(f"Windows x64 NSIS 安装包、完整便携目录及 ZIP 已生成于 {release}")
    print(f"已核对 PE 架构、{web_count} 项前端资源、安装器与便携包一致性及 ZIP 文件摘要")
    print("Windows 安装、WebView2 启动及更新验收待完成。")


if __name__ == "__main__":
    main()
