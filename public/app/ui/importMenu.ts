interface SetupImportMenuOptions {
  button: HTMLButtonElement;
  menu: HTMLElement;
  scrim: HTMLElement;
  onLoadUrl: () => void;
  onImportFile: () => void;
  onImportOmeZarr: () => void;
}

export function setupImportMenu(options: SetupImportMenuOptions): void {
  const { button, menu, scrim, onLoadUrl, onImportFile, onImportOmeZarr } = options;

  const isOpen = (): boolean => !menu.hidden;

  const close = (): void => {
    menu.hidden = true;
    scrim.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };

  const open = (): void => {
    menu.hidden = false;
    scrim.hidden = false;
    button.setAttribute("aria-expanded", "true");
  };

  const runAction = (action: string): void => {
    close();

    if (action === "url") {
      onLoadUrl();
    } else if (action === "file") {
      onImportFile();
    } else if (action === "ome-zarr") {
      onImportOmeZarr();
    }
  };

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (isOpen()) {
      close();
    } else {
      open();
    }
  });

  scrim.addEventListener("click", close);

  menu.addEventListener("click", (event) => {
    const item = (event.target as HTMLElement).closest<HTMLButtonElement>(".menu__item");
    if (item?.dataset.action) {
      runAction(item.dataset.action);
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) {
      close();
      button.focus();
    }
  });
}
