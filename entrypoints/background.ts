// Opens the assistant. It holds no task state, keys or message handlers.
export default defineBackground(() => {
  const c = globalThis.chrome as typeof chrome | undefined;
  browser.action.onClicked.addListener((tab) => {
    const side = (globalThis as { browser?: { sidebarAction?: { open(): Promise<void> } } }).browser?.sidebarAction;
    if (side) { void side.open(); return; }
    const win = (): void => { void browser.windows.create({ url: browser.runtime.getURL("/sidepanel.html"), type: "popup", width: 420, height: 860 }); };
    if (c?.sidePanel?.open && tab.windowId !== undefined) c.sidePanel.open({ windowId: tab.windowId }).catch(win);
    else win();
  });
});
