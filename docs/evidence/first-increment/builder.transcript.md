# Builder (OpenCode)

→ loads the skill `ripple`

→ runs code
```text
const a=await tools.ripple.agents({});const i=await tools.ripple.inbox({});return {a,i}
```

```text
{"a":{"you":"builder","version":"0.1.0","agents":[{"name":"builder","status":"active"},{"name":"coordinator","status":"active"}]},"i":{"messages":[{"id":"msg_q61eek6yb6qz9t8t89a5","kind":"note","from":"coordinator","to":"builder","conversation":"msg_q61eek6yb6qz9t8t89a5","sent_at":"2026-12-11T10:04:54.229Z","state":"unread"}],"open":1}}
```

→ runs code
```text
return await tools.ripple.read({ids:["msg_q61eek6yb6qz9t8t89a5"]})
```

```text
{"messages":[{"id":"msg_q61eek6yb6qz9t8t89a5","kind":"note","from":"coordinator","to":"builder","conversation":"msg_q61eek6yb6qz9t8t89a5","sent_at":"2026-12-11T10:04:54.229Z","state":"read","body":"Task: Implement slugify(text: string): string in src/slugify.ts and export it.\n\nWorkspace: ~/Development/ripple/.worktrees/isolation/dist/real-run/2026-12-11T10-04-44.662Z/workspace\n\nRules:\n- lowercase;\n- words joined by single hyphens;\n- no leading or trailing hyphen;\n- punctuation removed.\n\nAsk me (a question reply in this conversation) before you decide how accented letters such as \"é\" or \"ñ\" are handled.\n\nAdd tests in src/slugify.test.ts covering every rule, and run `bun test` in the workspace.\n\nReport back with a result reply in this conversation containing: the files you changed, the exact test command, and its output."}],"unread_left":0}
```

→ runs code
```text
return await tools.ripple.reply({to:"msg_q61eek6yb6qz9t8t89a5",kind:"question",idempotency_key:"slug-q1",body:"How should accented letters be handled? Options: (A) transliterate to ASCII via NFD and strip diacritics (é->e, ñ->n) [recommended]; (B) keep them as-is (lowercased); (C) drop them. Reply with A, B or C."})
```

```text
{"error":{"code":"invalid_argument","message":"message is required.","argument":"message"}}
```

→ runs code
```text
return await tools.ripple.reply({message:"msg_q61eek6yb6qz9t8t89a5",kind:"question",idempotency_key:"slug-q1",body:"How should accented letters be handled? Options: (A) transliterate to ASCII via NFD and strip diacritics (é->e, ñ->n) [recommended]; (B) keep them as-is (lowercased); (C) drop them. Reply with A, B or C."})
```

```text
{"id":"msg_naswmygwc2br7d42jb2z","conversation":"msg_q61eek6yb6qz9t8t89a5","to":"coordinator","sent_at":"2026-12-11T10:05:03.398Z","replay":false}
```

→ runs code
```text
return await tools.ripple.wait({})
```

```text
{"messages":[{"id":"msg_keyrev589vzmvp6z6p0q","kind":"answer","from":"coordinator","to":"builder","conversation":"msg_q61eek6yb6qz9t8t89a5","reply_to":"msg_naswmygwc2br7d42jb2z","sent_at":"2026-12-11T10:05:05.809Z","state":"read","body":"A: transliterate to plain ASCII (é -> e, ñ -> n), e.g. NFD + strip combining diacritics. For any other doubt, choose the simplest option and say why in your result."}],"abandoned":[],"unread_left":0}
```

→ shell `mkdir -p src && cat > src/slugify.ts <<'E'
export function slugify(text: string): string {
	return text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}
E
cat > src/slugify.test.ts <<'E'
import { expect, test } from "bun:test";
import { slugify } from "./slugify";

test("lowercases", () => expect(slugify("Hello")).toBe("hello"));
test("joins words with single hyphens", () => expect(slugify("a   b -- c")).toBe("a-b-c"));
test("trims leading and trailing hyphens", () => expect(slugify("  -Hi there- ")).toBe("hi-there"));
test("removes punctuation", () => expect(slugify("Hello, World!")).toBe("hello-world"));
test("transliterates accents", () => expect(slugify("Árbol café Español ñandú")).toBe("arbol-cafe-espanol-nandu"));
E
bun test 2>&1`

```text
bun test v1.4.5 (a7733435c)

 5 pass
 0 fail
 5 expect() calls
Ran 5 tests across 1 file. [11.00ms]
```

→ runs code
```text
return await tools.ripple.reply({message:"msg_q61eek6yb6qz9t8t89a5",kind:"result",idempotency_key:"slug-result-1",body:"Done (accents per your answer A: NFD + strip diacritics).\nFiles: src/slugify.ts (new, exports slugify), src/slugify.test.ts (new, 5 tests: lowercase, single hyphens, no leading/trailing hyphen, punctuation removed, accents).\nCommand: bun test (in workspace)\nOutput:\nbun test v1.4.5 (a7733435c)\n 5 pass\n 0 fail\n 5 expect() calls\nRan 5 tests across 1 file. [11.00ms]\nNot done: no commit made; bun run validate/Biome not run."})
```

```text
{"id":"msg_1zd34knetjkywhb7je1n","conversation":"msg_q61eek6yb6qz9t8t89a5","to":"coordinator","sent_at":"2026-12-11T10:05:12.393Z","replay":false}
```

→ runs code
```text
return await tools.ripple.wait({timeout_seconds:0})
```

```text
{"messages":[],"abandoned":[],"unread_left":0}
```

**builder:** I implemented `slugify` in `src/slugify.ts`, added five tests, and sent the coordinator a result reply in the handover conversation. `bun test` passes all 5 tests. I did not run `bun run validate` or Biome, and I made no commit.

The coordinator chose option A for accented letters. They are transliterated to plain ASCII, so "é" becomes "e" and "ñ" becomes "n".

The tests are in `src/slugify.test.ts`. They cover lowercasing, single hyphens between words, no leading or trailing hyphen, punctuation removal and accents.

Output of `bun test`:
```
bun test v1.4.5 (a7733435c)
 5 pass
 0 fail
 5 expect() calls
Ran 5 tests across 1 file. [11.00ms]
```
