# dsh-split-view

Split view for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH). Open up to 4 chats side by side in the main column, like in Claude or Codex.

![preview](docs/preview.svg)

## Features

- Drag a chat from the left sidebar onto the left, right, top, or bottom edge of the chat area to split it.
- Drop on the edge of an existing pane to split it again (max 4 panes). Drop in the center of a pane to replace its chat.
- Right-click a chat in the sidebar: **Open in split right** or **Open in split below**.
- Click a pane to focus it. The focused pane has a blue top line, and the sidebar follows it.
- Chats that are open in panes are highlighted in the sidebar.
- Drag a divider to resize. Double-click a divider to reset to 50/50.
- Each pane header has the native chat menu (…), **Show only this chat**, and **Close pane**.
- With one chat open, the stock DSH view is used without changes.
- The layout is saved across reloads.

## Install

From GitHub (recommended): open **Plugins** > **Add plugin** in DSH and enter:

```
github:vec715/dsh-split-view
```

Or from the command line:

```sh
dsh plugin add github:vec715/dsh-split-view
```

To pin a version, add a tag or commit: `github:vec715/dsh-split-view#v1.0.0`.

From a local clone (for development):

1. `git clone https://github.com/vec715/dsh-split-view.git`
2. In **Plugins** > **Add plugin**, enter the absolute path of the cloned folder.

After installing, reload the window (or restart DSH).

## How it works

This is a DSH client bundle. It does not patch the app.

- In single view it changes nothing in the UI.
- With 2+ panes it shadows the `main` slot's `conversation` cell and renders one embedded Conversation per pane, each bound to its own Session through the host `SessionProvider`. This is the same path the right sidebar uses for subagent chats.
- Drop targets during a sidebar drag render in the `shell.overlay` slot.
- Sidebar context menu actions use `ctx.contextMenus`.

## Limitations

- Split panes show the chat view only. View tabs, header actions (subagent tree, jobs), and the right sidebar toggle from the native header are not in the pane header. Use the keyboard shortcut for the right sidebar.
- Sidebar drag detection and row highlight use the sidebar row attribute `data-row-key="session:<id>"`. A DSH update can change it.
- With a manually ordered sidebar, dragging a chat out may re-save the order.

Tested with DSH 0.2.2-rc.5.
