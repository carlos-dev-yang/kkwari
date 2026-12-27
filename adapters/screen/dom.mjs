// A DOM screen paints synchronously. If it loads resources asynchronously,
// it must finish setup before mounting or present a loading state first.
export function domScreen(setup) {
  return function mount({ main, controller, send = controller.send, present = () => {} }) {
    const render = setup(main, send)
    return controller.watch((view) => {
      render(view)
      present(view)
    })
  }
}
