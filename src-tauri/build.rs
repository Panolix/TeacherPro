fn main() {
    // pyke's prebuilt macOS ONNX Runtime static lib (pulled in via fastembed/ort-sys)
    // calls `___isPlatformVersionAtLeast`, which lives in Clang's runtime library.
    // Rust links with `-nodefaultlibs`, so link `libclang_rt.osx.a` explicitly on macOS.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        if let Ok(output) = std::process::Command::new("clang")
            .arg("--print-file-name=libclang_rt.osx.a")
            .output()
        {
            let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if output.status.success()
                && !path.is_empty()
                && std::path::Path::new(&path).is_file()
            {
                println!("cargo:rustc-link-arg={path}");
            }
        }
    }
    tauri_build::build()
}
