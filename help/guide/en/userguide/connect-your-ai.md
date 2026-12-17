---
title: "Connect your AI"
order: 202
---
## Connect your AI assistant to Archiyou

An AI assistant can work with your Archiyou account: look things up in the library and the documentation, write scripts and save them to your account, and publish them when you ask it to. It works with any assistant that supports **MCP connectors** (Claude, Claude Code, and others).

### Connect

1. In Archiyou, open your account menu and choose **Connected apps**. Copy the address shown there; it looks like `https://<your Archiyou domain>/mcp`.
2. Give the address to your assistant:
   * **Claude** (web, desktop, phone): Settings, Connectors, *Add custom connector*, and paste the address.
   * **Claude Code**: `claude mcp add --transport http archiyou <address>`
   * Another assistant: add it as a *remote MCP server* with that address.
3. The assistant opens a page of Archiyou. Sign in if you are not, and choose what it may do. You never give the assistant your password.

### What you allow

| | |
|---|---|
| **Read** | Read your scripts, search the library, read the documentation. Always on. |
| **Save** | Create scripts in your account and save new versions of yours. The version before stays in the script's history. |
| **Publish** | Publish a script as a configurator, share a script, edit or take down what is published. Off unless you tick it: this is what other people get to see. |

To change this later, end the connection and connect again.

### What the assistant can do

* **Look things up**: the modelling guide, the API, these pages and the example scripts.
* **Find a starting point**: published configurators and shared scripts in the library, and your own scripts.
* **Save a script** to your account, and give you the link to open it in the editor.
* **Publish** it as a configurator, with a title and description, listed in the public library or reachable by its link only; **share** a script with everyone or with users you name.
* **Show the social card**: what a link to your configurator looks like when it is posted, also for a link that opens on values of your choice ("the 3 metre version").

Two things happen in your browser, not through the assistant:

* **Running a script.** The assistant cannot run a script through this connection. Open the link it gives you: the editor runs it and shows the model, or the error. An assistant with a terminal can check a script first with the Archiyou command line (`npx @archiyou/cli`).
* **Pictures.** The preview picture of a published version, and the picture on its social card, are drawn by your browser. They are added the next time you open your scripts in Archiyou; until then the card shows the title and description.

### End a connection

**Connected apps** lists every connection, what it may do and when it was last used. *Disconnect* ends it at once.
