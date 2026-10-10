# @designos/ai

What the web stack knows of AI. It calls no model: every model call is made by the Python worker in
`apps/ai-worker`, through LangChain (Rule 4, ADR-0012).

## Prompt files

`prompts/<name>.v<N>` is a prompt and its version; the name with its version is kept on every AI job. A new
wording is a new file with the next number, never an edit of a file that jobs were answered with.

```
task: text.generate
--- system
What the model is told about its work. Write in {language}.
--- human
Room: {room}
```

- The first line names the task the prompt is for.
- `--- system` and `--- human` start a message; the text up to the next such line is its content.
- `{name}` is filled in from the job's input. A brace that is meant as a brace is written twice: `{{` and `}}`.
- The API reads the files to refuse a job whose prompt does not exist, is for another task, or whose input
  lacks something the prompt needs. The worker reads the same files into a `ChatPromptTemplate`.
- No model is named in a prompt (Rule 3).
