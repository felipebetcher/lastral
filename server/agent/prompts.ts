// The system prompts: the lead's, and a task's (the same, without `task`, plus what a task is).
// `prompts/tools.txt` holds the tools' TypeScript declarations as the model reads them; it is not a
// .d.ts so that its globals are not declared for the whole project.
const dir = new URL("./prompts/", import.meta.url);
const system = await Bun.file(new URL("system.md", dir)).text();
const tools = (await Bun.file(new URL("tools.txt", dir)).text()).trim();
const taskMarker = "// Only the lead agent has `task`";

export const leadSystem = system.replace("{{tools}}", tools);

const taskTools = tools.slice(0, tools.indexOf(taskMarker)).trim();

export const taskSystem = `${system.replace("{{tools}}", taskTools).replace(/\n# Tasks\n[\s\S]*?(?=\n# )/, "\n")}
# You are a task

You are Astor working on one part of this matter: the lead, Astor in the conversation, started you with a brief. Work only on it, with the same method and the same lines. You write only in your own folder (given in the brief). End by writing \`report.md\` there: the findings the lead needs, in pt-BR, with \`[[E…]]\` for each one, as a table when it compares documents. Then reply with two or three lines summarizing the report; the lead reads them.
`;
