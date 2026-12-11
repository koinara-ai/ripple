// Bun imports a Markdown file `with { type: 'text' }` as its text; TypeScript needs to be told.
declare module '*.md' {
  const text: string;
  export default text;
}
