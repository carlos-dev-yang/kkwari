//! Compile the booking example for tests in this checkout. Installed apps
//! use their own build script and workflow directory, created by kkwari init.
use std::{env, fs, path::PathBuf};

fn main() {
    let app = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("booking");
    let seats = app.join("features/seats");
    fs::create_dir_all(&seats).unwrap();
    for name in ["contract.json", "mod.rs"] {
        let source = format!("../examples/booking/seats/{name}");
        println!("cargo:rerun-if-changed={source}");
        fs::copy(source, seats.join(name)).unwrap();
    }
    if let Err(diag) = kkwari_compiler::build_app(&app, None) {
        println!("cargo:error=KKWARI {diag}");
        std::process::exit(1);
    }
}
