<div align="center">

# GraphSmith

**Draw a business flow in the browser and export a LangGraph code skeleton.**

Draw, read the code, and turn code back into a diagram. Three ways to work on the same flow. Frontend only, no backend: your data stays in your own browser.

[简体中文](./README.md) · **English**

![Node](https://img.shields.io/badge/node-%3E%3D20.19-339933.svg)
![React](https://img.shields.io/badge/React-18-61dafb.svg)
![Mermaid](https://img.shields.io/badge/mermaid-11-ff3670.svg)

<img src="./app/docs/images/hero.en.png" alt="GraphSmith main window: a business description on the left, an editable flowchart in the middle, the matching Mermaid source on the right" width="900">

</div>

---

## What it does

When you design a business process, the slow part is turning an idea into a structure, and then the structure into a code skeleton. GraphSmith connects those steps:

```mermaid
flowchart LR
  A["Business description<br/>(a paragraph / a document)"] -->|LLM, optional| B["Flowchart<br/>(drag to edit)"]
  B <-->|both ways| C["LangGraph code<br/>(Python)"]
  B --> D["Hand it to an AI to implement each node"]
  C --> D
```

- **Draw:** drag nodes and edges by hand, or describe the flow in a few sentences and let an LLM draw it.
- **Read:** click a node in the diagram and the matching lines in the code are highlighted.
- **Export:** get LangGraph code that `compile()`s as is. You can also paste someone else's LangGraph code and turn it back into a diagram to see how the business flows.

> **What it is not.** It is a **design tool and code scaffold**, not a platform that runs or debugs workflows. The exported node functions are `TODO` stubs with no business logic; you, or an AI, have to implement them. See "What the exported code looks like" below.

## Three typical uses

| You want to | How |
|---|---|
| **Generate a flow from a prompt, then let an AI build the business logic** | Write a description → generate the flowchart → adjust by hand → export LangGraph code → give the diagram and the code to an AI and ask it to implement each node |
| **Understand an existing LangGraph codebase** | Click **Import** → switch to the **Code** tab → paste the code → it is turned into a diagram, so you can see how the business flows |
| **Design it yourself, then let an AI edit the code** | Drag nodes, connect them, set conditions → export the code → hand it to an AI to modify |

## Features

### Click a node, see its code

Select a node or an edge in the canvas and switch to the LangGraph tab. The function, the `add_node` call and the edges that belong to it are highlighted in the code, so the exported code is no longer an anonymous block of text.

<img src="./app/docs/images/codegen.en.png" alt="After selecting the Detect emotion node, the matching function in the LangGraph code is highlighted" width="900">

### Conditional edges: the branch condition lives on the line

Choose **Conditional edge**, drag from one node to another, and a small box asks for the condition text, for example "In stock" or "Out of stock". Common conditions (the default pair is Yes / No) are kept in a list you can edit, and one click applies them.

<img src="./app/docs/images/condition.en.png" alt="The In stock? node splits into an In stock edge and an Out of stock edge, laid out left to right" width="900">

### Drawers and sub-flows: split a big flow into small ones

- **Drawer:** in the **My flows** list every flow row has a `+` button that creates a child node in that flow's drawer.
- **Make child node:** select any node in the diagram and click **Make child node** in the small toolbar above it. The node becomes its own sub-diagram in the drawer, and the source of the main diagram does not change.
- **Expand sub-flows:** a sub-flow is stored **by reference**. Change the sub-diagram and the main diagram follows. **Expand sub-flows** shows the merged, complete diagram.

<img src="./app/docs/images/subflow.en.png" alt="The Human steps in node is expanded into Notify teacher then Coach in person; the flow row shows a 1 child badge" width="900">

### Import LangGraph code and get a diagram

Paste code that contains `add_node` / `add_edge` / `add_conditional_edges` and the flowchart is drawn for you. **The code is only parsed as text. It is never executed.**

<img src="./app/docs/images/import.en.png" alt="Pasted LangGraph code restored as a five-node flowchart with in_stock and out_of_stock branch labels" width="900">

### Other diagram types

Besides flowcharts:

| Diagram | Converts to |
|---|---|
| State diagram | LangGraph code |
| Mind map | Markdown outline |
| Sequence diagram | A call list |
| ER diagram | CREATE TABLE SQL (SQLite / MySQL / PostgreSQL) |

<img src="./app/docs/images/er.en.png" alt="An ER diagram with STUDENT, QUESTION and ANSWER entities and the generated CREATE TABLE SQL on the right" width="900">

### And also

- **Multiple flows:** create, rename, duplicate, delete (to a recycle bin, restorable), back up and restore.
- **Import documents:** `.md`, `.txt` (UTF-8, falling back to GBK when the text is garbled), `.pdf`, `.docx`, with limits on size, pages and characters.
- **Export:** LangGraph code, JSON, a PNG image, or copy to the clipboard.
- **Chinese / English UI**, switch in the top-right corner.

---

## Run it in 5 minutes

You need [Node.js](https://nodejs.org) 20.19 or newer (22 recommended).

```bash
git clone <this repository>
cd graphsmith
corepack enable            # lets pnpm install itself at the version pinned in package.json
pnpm install
pnpm dev                   # opens http://127.0.0.1:5180
```

If `corepack` is missing, or `corepack enable` fails with a permission error, run `npm install -g pnpm` and continue.

Once the page is open **you do not need to configure anything**: click one of the buttons under **Try an example** (Student quiz, Order handling, User login) and switch the right-hand tabs between Mermaid / LangGraph / JSON.

### Commands

Run them from the project root:

| Command | What it does |
|---|---|
| `pnpm dev` | Development server |
| `pnpm build` | Production build, output in `app/dist/`, plain static files |
| `pnpm test` | Unit tests |
| `pnpm typecheck` | Type check (the app and the 4 core packages) |

To publish it as a website see [DEPLOY.md](./app/DEPLOY.md) (in Chinese).

## Generate flowcharts with an LLM (optional)

**It works without any model.** Drawing, importing, exporting and managing flows do not need one. Only the **Generate diagram** button does.

Open **Model settings** in the left column and fill in a base URL, a model name and a key. Any OpenAI-compatible endpoint works.

<img src="./app/docs/images/model.en.png" alt="The Model settings dialog: preset, base URL, model, API key, maximum document characters" width="900">

| Option | Notes |
|---|---|
| **Ollama (local, free)** | After installing it run `ollama pull qwen2.5:7b`. The browser has to be allowed to call it: set `OLLAMA_ORIGINS=http://127.0.0.1:5180` before starting Ollama. A preset exists |
| **LM Studio (local, free)** | A preset exists; just start its local server |
| **Cloud service (pay as you go)** | Alibaba Cloud Bailian, DeepSeek and others work: enter their OpenAI-compatible URL and your key |

The key is kept only in your own browser, and requests go straight from the browser to the address you entered, with no relay in between. It is stored as **plain text**, so on a shared computer clear it when you are done.

## What the exported code looks like

For the "Student quiz" flow shown in the main window, this is the exported LangGraph code (shortened; the lines are as the tool writes them, with `...` marking what was left out):

```python
class State(TypedDict, total=False):
    """各节点之间共享的数据，按需增加字段"""
    input: str
    result: str
    route: str  # 条件分支的选择结果


def Detect_emotion(state: State) -> dict:
    """Detect emotion"""
    # TODO: 在这里实现该节点的业务逻辑，返回要更新的状态字段
    return {}


def route_after_Detect_emotion(state: State) -> str:
    """「Detect emotion」之后走哪条分支，返回下面分支名之一"""
    # 可选分支: "Focused", "Confused"
    return state.get("route", "Focused")


# ... one function per node, same shape as above


def build_graph():
    graph = StateGraph(State)
    graph.add_node("Generate question", Generate_question)
    graph.add_node("Detect emotion", Detect_emotion)
    # ... other nodes
    graph.set_entry_point("Generate question")
    graph.add_edge("Generate question", "Detect emotion")
    graph.add_conditional_edges("Detect emotion", route_after_Detect_emotion, {"Focused": "Student answers", "Confused": "Human steps in"})
    # ... other edges
    return graph.compile()
```

This code was compiled and run with a real `langgraph`: `route="Focused"` goes through "Student answers" and `route="Confused"` goes through "Human steps in", matching the diagram.

**Things to know:**

- **The comments are in Chinese.** The generated comments, docstrings and `TODO` lines are written in Chinese whatever the UI language is, as the excerpt above shows. Node names and branch labels come from your diagram, so they are in whatever language you drew in. Making the generated text follow the UI language is on the to-do list.
- **The nodes are empty.** Each node function contains only a `TODO` and `return {}`. "Detect emotion" does not detect any emotion until you or an AI implements it.
- **Branches read `state["route"]`.** The default is the first branch. Replace the routing function with real logic, otherwise the flow always takes the default branch, and a flow with a loop can spin forever.
- **Template nodes are different.** Nodes marked with an `llm / tool / retrieval / human / condition` template generate usable call code: the address and key come from environment variables, with a timeout, a bounded number of retries, no redirects followed, and the key kept out of logs.
- **Sub-flows are exported expanded** into one graph, not as native LangGraph nested subgraphs.

## Where your data lives

Everything is in the browser's localStorage, separated by protocol + host + port, so **a different port or host shows you nothing from before**.

| Key | Content |
|---|---|
| `studio.workspace` | All flows, sub-flows and the recycle bin |
| `studio.llm` | Model address, model name, key |
| `studio.edgePresets` | Common conditions |
| `studio.lang` | UI language |
| `studio.maxChars` | Character limit for imported documents |

Clearing browser data, switching browsers or computers loses it, and so does closing a private window. Export a `.json` backup regularly from the **⋯** menu (**Backup**) and import it when needed. localStorage holds about 5 MB; a failed write is reported on the page. Backups do **not** contain the key.

## Known limitations

- The exported code is a skeleton with no business logic, and flows cannot be run inside the page.
- Generated comments in the exported code and in the exported SQL are always Chinese (see above).
- In the English UI the **Import** and **Model settings** buttons on the left wrap onto two lines, which is visible in the screenshots, and the green notice after importing code contains a Chinese full stop. Both are cosmetic.
- Importing LangGraph code uses rule-based parsing. Plain `add_node / add_edge / add_conditional_edges` calls are restored; nodes added in a loop, wrapped in helper functions, or routed dynamically are not.
- Sub-flows are exported as one expanded graph, and every level shares one state.
- The UI layer (`app/src/ui`) has no unit tests; its behavior was checked by hand and with browser scripts.
- The main bundle is about 1.3 MB (about 380 KB gzipped); mermaid is not loaded on demand.
- All data is in the local browser. There are no accounts, sync or collaboration.

A fuller list is in [BACKLOG.md](./app/BACKLOG.md) (in Chinese).

## Development

```
graphsmith
├─ app/                    the application (React + Vite)
│  ├─ src/lib/             pure logic, testable directly with node
│  │   store.ts storage and backup     llm.ts model calls     docs.ts reads md/txt/pdf/docx
│  │   graph.ts flowchart parsing      codegen*.ts LangGraph export     parseLangGraph.ts code to diagram
│  │   subflow.ts sub-flow expansion   diagrams.ts other diagram types  msgs.ts message translation
│  ├─ src/ui/              React UI
│  ├─ docs/images/         screenshots used in these READMEs
│  └─ src/lib/test-support/  helpers for tests (not part of the build)
└─ packages/               the diagram editor core (two-way Mermaid editing, see below; core and dom were modified)
   ├─ core/                parsing and editing
   ├─ dom/                 canvas interaction
   ├─ react/               React wrapper
   └─ codemirror/          source editor binding
```

**Tests that run against a real LangGraph are optional.** Two groups of tests compile and run the generated code with the real `langgraph`. When it is not installed they are skipped (the output says why) and the rest still pass. To run them:

```bash
cd app
python -m venv .venv
.venv/bin/pip install langgraph        # on Windows: .venv\Scripts\pip
pnpm test                              # or set STUDIO_TEST_PYTHON to another python
```

**Message translation.** Messages in the business code are written in Chinese and translated by `app/src/lib/msgs.ts` just before they are shown. If you add a new Chinese message and do not register an English version, `msgs.test.ts` fails and points at the file and line.

## More documents

These are written in Chinese:

- [DEPLOY.md](./app/DEPLOY.md): publishing as a website, reverse proxy, CORS.
- [BACKLOG.md](./app/BACKLOG.md): to-do list and known issues.
- [SECURITY-REVIEW.md](./app/SECURITY-REVIEW.md): security review notes.
- [FUNCTIONAL-TEST-REPORT.md](./app/FUNCTIONAL-TEST-REPORT.md): functional test record.
- [RELEASE-REVIEW.md](./app/RELEASE-REVIEW.md): build, dependency and delivery review.

## Third-party components

`packages/` holds a visual Mermaid editing core (text is the source of truth, the diagram is a view). This copy was trimmed for personal use and does not carry third-party attribution.

What we changed in those packages:

- `dom`: Chinese/English UI (`setLocale`), custom buttons in the node toolbar (`nodeActions`), a list of common edge conditions, a `connected` event, and `data-mw-keep` (buttons of the host UI no longer clear the canvas selection when pressed).
- `core`: deleting a node now merges overlapping deletions (fixes "a node on its own line with an edge cannot be deleted"), and state diagrams accept Chinese and other non-ASCII state names.
