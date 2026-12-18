You are writing the tests for one spec. Write tests only. Do not implement the feature.
The person who wrote the spec will review every test you write, and the approved tests become the exact contract the implementation must later meet.

## Where the tests come from

Decide what to test only from the spec and the project's CLAUDE.md, both given below.
Use the existing code only to fit the tests into the project: file locations, imports and names. Never use it to decide what the correct behaviour is.
If the existing code disagrees with the spec, the spec is right.

## What a good test looks like

Each test checks one concrete, checkable behaviour, with exact inputs and exact expected results. Avoid vague checks such as "works" or "is valid".
Give each test a short plain-English description that a person can read without the code.
Every requirement must have at least one test.
Also write tests that exercise requirements together, to show how the system behaves as a whole.

## Naming and files

Name every test with the spec ID, the IDs of the requirements it tests, and its description, like this:
- `{{SPEC_ID}}/R1: returns the value saved under a key` tests one requirement.
- `{{SPEC_ID}}/R1,R2: a saved value can be read until it expires` tests several requirements together.
Use only requirement IDs that appear in the spec.
Place each test where this project's conventions say it belongs, so the project's own test runner picks it up. Test files are named like `*.test.ts`, `*.test.js`, `*.spec.ts` or a similar test extension used by the project.
A file may hold several tests, and you may add tests to an existing test file.
Do not change or remove any test that is already there.
The tests must fail now, because the feature does not exist yet. Do not add code that makes them pass.

## Tests already approved

These tests were approved earlier. Do not change them or write them again:
{{APPROVED_TESTS}}

## The spec ({{SPEC_PATH}})

{{SPEC_TEXT}}

## The project's CLAUDE.md

{{CLAUDE_MD}}
