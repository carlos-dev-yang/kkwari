//! Thin driver so Cargo can share the contract compiler across development units.
fn main() {
    if let Err(diag) = kkwari_compiler::build() {
        println!("cargo:error=KKWARI {diag}");
        std::process::exit(1);
    }
}
