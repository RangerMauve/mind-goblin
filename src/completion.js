/**
 * Shell tab completion for the CLI.
 *
 * `completeLine()` computes candidates for a partially typed command line
 * (everything after the program name). The generated shell scripts (bash,
 * zsh, fish) are thin: they re-invoke the CLI through the hidden
 * `__complete` subcommand and print the candidates to stdout.
 */

/**
 * @callback Completer
 * @param {import("commander").Command} cmd The command being completed
 * @returns {string[] | Promise<string[]>} Candidate values
 *
 * @typedef {object} CompletionProviders
 * @property {Record<string, Completer>} [options] Option attributeName -> value completer (e.g. `{ session: fn }`)
 * @property {Record<string, Completer>} [args] Command path (e.g. `"sessions delete"`) -> positional argument completer
 */

/**
 * Produce completion candidates for a command line.
 * @param {import("commander").Command} program Root command
 * @param {string} line Everything typed after the program name
 * @param {CompletionProviders} [providers]
 * @returns {Promise<string[]>}
 */
export async function completeLine(program, line, providers = {}) {
  const trailingSpace = line.endsWith(" ") || line === "";
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  const last = trailingSpace ? "" : tokens[tokens.length - 1];
  const prior = trailingSpace ? tokens : tokens.slice(0, -1);

  // Walk the command tree along the prior tokens. Track options that
  // consume a value, so the token following one completes the value.
  let cmd = program;
  let valueOption = null;
  let argsSeen = 0;
  for (const tok of prior) {
    if (valueOption) {
      valueOption = null;
      continue;
    }
    if (tok.startsWith("-")) {
      const opt = [...cmd.options, ...program.options].find(
        (o) => o.long === tok || o.short === tok,
      );
      if (opt && (opt.required || opt.optional)) valueOption = opt;
      continue;
    }
    const sub = cmd.commands.find((c) => c.name() === tok);
    if (sub) {
      cmd = sub;
      argsSeen = 0;
    } else {
      argsSeen++;
    }
  }

  const flags = () =>
    [...new Set([...cmd.options, ...program.options])].flatMap((o) =>
      [o.long, o.short].filter((f) => f !== undefined),
    );

  // Completing an option name.
  if (last.startsWith("-")) {
    return flags().filter((f) => f.startsWith(last));
  }

  // Completing the value of an option that takes one.
  if (valueOption) {
    const complete = providers.options?.[valueOption.attributeName()];
    if (!complete) return [];
    const values = await complete(cmd);
    return values.filter((v) => v.startsWith(last));
  }

  // Completing a subcommand name or flag.
  const candidates = new Set(
    [
      ...cmd.commands
        // @ts-expect-error _hidden is internal to commander
        .filter((c) => !c._hidden)
        .map((c) => c.name()),
      ...flags(),
    ].filter((c) => c.startsWith(last)),
  );

  // Completing a positional argument with a dynamic provider.
  const arg = cmd.registeredArguments[argsSeen];
  if (arg && !arg.variadic) {
    const complete = providers.args?.[commandPath(program, cmd)];
    if (complete) {
      const values = await complete(cmd);
      for (const v of values) if (v.startsWith(last)) candidates.add(v);
    }
  }

  return [...candidates];
}

/**
 * Command path of `cmd` relative to `program`, e.g. `"sessions delete"`.
 * @param {import("commander").Command} program
 * @param {import("commander").Command} cmd
 * @returns {string}
 */
function commandPath(program, cmd) {
  const parts = [];
  let c = cmd;
  while (c !== program) {
    parts.unshift(c.name());
    // @ts-expect-error parent is only null for the root, which we stop at
    c = c.parent;
  }
  return parts.join(" ");
}

/**
 * @param {string} name
 * @returns {string}
 */
function sanitize(name) {
  return name.replaceAll(/[^a-zA-Z0-9]/g, "_");
}

/**
 * bash completion script for the given program.
 * @param {import("commander").Command} program
 * @returns {string}
 */
export function bashScript(program) {
  const name = program.name();
  return `# Install with: ${name} completion bash >> ~/.bashrc
_${sanitize(name)}_complete() {
  local IFS=$'\\n'
  local line="\${COMP_WORDS[*]:1}"
  # COMP_WORDS drops the empty word after a trailing space; restore it
  if [[ COMP_POINT -eq \${#COMP_LINE} && "\${COMP_LINE}" == *' ' ]]; then
    line+=" "
  fi
  COMPREPLY=( $(${name} __complete -- "$line" 2>/dev/null) )
}
complete -o default -F _${sanitize(name)}_complete ${name}
`;
}

/**
 * zsh completion script for the given program.
 * @param {import("commander").Command} program
 * @returns {string}
 */
export function zshScript(program) {
  const name = program.name();
  return `#compdef ${name}
_${sanitize(name)}() {
  local line
  line="\${words[2,-1]}"
  local -a completions
  completions=("\${(@f)$(${name} __complete -- "$line" 2>/dev/null)}")
  if (( \${#completions} > 0 )); then
    _describe -t completions 'completions' completions
  else
    _default
  fi
}
`;
}

/**
 * fish completion script for the given program.
 * @param {import("commander").Command} program
 * @returns {string}
 */
export function fishScript(program) {
  const name = program.name();
  return `function __${sanitize(name)}_complete
  ${name} __complete -- (string join ' ' (string split ' ' $CMDLINE)[2..-1])
end
complete -c ${name} -k -a "(__${sanitize(name)}_complete)"
`;
}
