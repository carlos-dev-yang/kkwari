//! Print a selected, validated authoring catalogue without linking any task.
//! The caller supplies the engine directory as cwd. No cache or server.
fn main() {
    let mut args = std::env::args().skip(1).peekable();
    let result = if args.next_if(|arg| arg == "--sources").is_some() {
        kkwari_compiler::describe_with_sources(args.collect())
    } else {
        kkwari_compiler::describe(args.collect())
    };
    match result {
        Ok(catalog) => println!("{catalog}"),
        Err(diagnostic) => {
            eprintln!("KKWARI {diagnostic}");
            std::process::exit(1);
        }
    }
}
