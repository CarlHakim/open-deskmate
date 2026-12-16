# Rich answers in OpenDeskMate

Ask for a table, a chart or a small interactive example in your own words. For example, ask “Show my weekly sales as a bar chart.” If the agent returns an interactive chart, you can select a bar or switch to a table without sending another message. Some controls become available only after the agent finishes. If you see code instead of a preview, check your display setting and ask the agent to correct the format.

## Choose how answers appear

- **Chat Mode** — Open **Appearance → Rich answers**.
- **Build Mode** — Open **Activity bubbles** at the top of the AI Build Operator and find **Rich answers**.

Each agent has a separate preference for each mode. **Automatic** is the Chat default. **Rich** encourages the agent to add visual explanations. **Compact** is the Build default and limits the space previews take. **Text only** uses ordinary Markdown without interactive blocks. The separate activity setting controls tool bubbles.

Use the expand icon to see a larger chart, table or preview. Press **Esc** to return. Open the **…** menu for extra actions. Follow-up prompts go into the draft so you can edit them before sending. Sorting a table, moving a slider or switching chart types works locally.

## 20 interactive features in AI answers

When an agent includes a chart, file, code sample or other content in a reply, you can often work with it directly in the chat. Find the feature below to see which controls to use in Chat Mode or Build Mode.

| # | Feature | How to use it |
|---|---|---|
| 1 | Charts | Change the chart type, switch to **Table**, or select a value and choose **Ask about point**. Export PNG, SVG or CSV. Available chart types depend on the data. |
| 2 | HTML previews | Switch between **Code** and **Preview**. The offline preview disables scripts and links. In Build, choose **Open in Build Preview** to check desktop, tablet and mobile widths. |
| 3 | Interactive mini apps | Ask for a simple JSX counter or unit converter. The viewer supports basic controls, expressions and simple state values. Arbitrary JavaScript and external packages are unsupported. |
| 4 | Diagrams | Ask for a Mermaid flowchart or sequence diagram. Zoom in or use **Ask about a diagram label** to explore a step. Only a subset of Mermaid syntax is supported. |
| 5 | Tables | Sort by column, drag a column edge to resize it, or open **Table tools** to filter, summarize and select data for copying or export to CSV or Excel. Choose **Chart** for suitable numeric data. |
| 6 | Code | Find text, wrap lines, copy or edit the source. In Build, **Compare with editor** lets you stage selected changes in the open file. **Create and review** creates an empty file and places the proposed contents in the editor. Use **Save file** to write them. |
| 7 | SVG illustrations | Zoom, pan, fit the image or export an SVG or PNG. |
| 8 | Images | Browse the gallery, select **Mark area**, drag over a region and add a note. Save a PNG or use **Request edit** to draft a follow-up. **Use in Build** sends a reference to the Build draft. |
| 9 | Comparisons | Choose **Compare** for two images, then drag the divider, view them side by side or select **Changes** to highlight visual differences. For text and code revisions, review individual changes before accepting them. |
| 10 | Metrics | Ask for a compact set of figures. Cards can include changes, small trend lines and progress rings when the agent supplies those values. |
| 11 | Long answers | Use **Jump to…**, **Collapse all**, **Expand all** or **Copy section**. You can collapse sections when a long answer has several headings at the same level. |
| 12 | Equations and calculators | Read typeset formulas. In a calculator, change inputs, select **Plot against** to change the horizontal axis or choose **Ask about result**. |
| 13 | Timelines | Switch between a timeline and a Gantt chart. Expand a milestone and choose **Create work item** to review the project, dates and description before confirming. |
| 14 | Sources | Open **Source details** to see which links appeared in tool activity, available excerpts and possible discrepancies. A recorded visit alone cannot establish that a claim is true. Export references or draft a request to **Check claims and conflicts**. |
| 15 | Maps | Select a marker or **Connect stops** to see the order of a trip. The lines show the sequence. Opening external directions shares the coordinates with the map provider. |
| 16 | Forms | Fill in the visible fields, choose any attachments and select **Add answers to draft**. Only visible answers are included. Review the draft and files before sending. Keep passwords and API keys out of forms. |
| 17 | File previews | Select **Preview** or **Choose local copy** to inspect a file. Page through PDFs, browse spreadsheet data or ZIP entries, and preview supported text, audio and video. Office previews simplify the original layout. Local previews accept files up to 24 MiB. |
| 18 | Version history | Choose **Edit → Save version**. Use the version selector to compare or restore revisions. Local edits are temporary. Keep a copy with **Scrapbook** or **Save version history**. From a completed regular chat, **Build this project** puts the selected version in a Build draft. |
| 19 | Selected text | Highlight a passage to simplify, translate, verify or ask about just that excerpt. Save it to the Scrapbook or confirm **Create task** for the selected project. |
| 20 | Verification reports | Expand **Verification report** or **Build report** on the latest completed answer when recorded results or changes exist. Inspect individual checks. Build can also show changed files, task token usage, preview, review and rerun controls. Undo requires an available checkpoint and confirmation. |

## Prompts to try

Copy one prompt into either mode. The first two use illustrative data.

> Make an interactive bar chart of example support tickets resolved on Monday, Tuesday and Wednesday, with values 12, 19 and 15. Use a deskmate chart block and include a one-sentence summary.

> Show an interactive calculator for the total cost of chairs. Use a deskmate calculator with formula `quantity * price`, quantity from 1 to 30 starting at 5, and price from 10 to 100 starting at 40 euros.

> Preview a small offline HTML welcome card with a dark background and a green heading. Use an html code fence with the metadata `artifact=welcome-card`. Keep the same name and language for later revisions.

For the last example, follow up with “Make the heading blue and add a subtitle. Return the complete revised block with the same metadata.” The new answer can then show both agent versions.

## What happens to files and edits in a chat?

An image hosted online can contact its host when loaded. The file viewer identifies the host before loading a remote image. For remote documents, choose a local copy. Inspect downloaded source before running it outside the preview.

Incognito keeps edit history in memory and omits the direct handoff to Build and the Workboard shortcuts. Explicitly saving, copying or downloading content can leave a copy outside the conversation.
