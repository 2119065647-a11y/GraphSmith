# @graphsmith/dom

Interactive WYSIWYG canvas for [Mermaid](https://mermaid.js.org): renders through your
`mermaid` instance for full fidelity, then overlays selection, drag-to-connect,
in-place text editing, entity popovers (shapes, arrow types, colors, cardinalities),
and keyboard editing, every gesture compiled to a minimal source edit by
[`@graphsmith/core`](https://npmjs.com/package/@graphsmith/core).

```ts
import mermaid from 'mermaid'
import { MermaidWysiwygEditor } from '@graphsmith/core'
import { MermaidCanvasView } from '@graphsmith/dom'

const editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B' })
new MermaidCanvasView({ editor, container: el, mermaid })
```
