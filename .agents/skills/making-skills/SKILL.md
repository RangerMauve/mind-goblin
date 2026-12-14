---
name: making-skills
description: Guide for adding a skill to a user's mind-goblin installation. Use when asked to create, add, or install a skill for the user.
---

# Adding a Skill

A skill is a directory named after the skill containing a `SKILL.md` file.

## SKILL.md format

```markdown
---
name: my-skill
description: What it does. Include trigger phrases ("use when...") so the model knows when to load it.
---

# Markdown instructions the agent follows once loaded.
```

The `name` field must match the directory name. If the user wants a skill created from scratch, fetch and follow the full spec at https://agentskills.io/specification first. Additional files (e.g. `references/`) can live in the same directory.

## Location

Copy the skill directory into the user's local skills folder. If it doesn't exist, create it:

| Platform | Path |
| -------- | ---- |
| Linux    | `~/.config/mindgoblin/skills/` |
| macOS    | `~/Library/Preferences/mindgoblin/skills/` |
| Windows  | `%AppData%\xdg.config\mindgoblin\skills\` |

Example (Linux):

    cp -r path/to/my-skill ~/.config/mindgoblin/skills/

The skill is then available in new sessions via the `skill` tool or `/skill <name>`.
