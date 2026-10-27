import { commandName, parseCommandUnits } from '../../../features/permissions/shellParser.ts';

const SETUP_COMMANDS = new Set(['cd', 'pushd', 'popd', 'export', 'set', 'unset']);
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time']);

/** Display-only heuristic; never executes commands or expands the host environment.
 * A compound command's entire output belongs to its first non-setup executable.
 */
export function bashCommandGroup(command: unknown, depth = 0): string {
  if (typeof command !== 'string' || !command.trim() || depth > 3) return 'Unknown command';
  const { units } = parseCommandUnits(command);
  const unit = units.find((entry) => !SETUP_COMMANDS.has(commandName(entry.command))) ?? units[0];
  if (!unit) return 'Unknown command';
  const words = [unit.command, ...unit.args];
  let index = 0;
  while (index < words.length) {
    const name = commandName(words[index++]);
    if (name === 'env') {
      // Skip env's flags and assignments rather than treating their values as commands.
      while (index < words.length) {
        const word = words[index];
        if (word === '--') { index++; break; }
        if (['-u', '--unset', '-C', '--chdir'].includes(word)) { index += 2; continue; }
        if (/^(?:-i|--ignore-environment)$/.test(word) || /^(?:--unset|--chdir)=/.test(word) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) { index++; continue; }
        if (word.startsWith('-')) return 'Unknown command';
        break;
      }
      continue;
    }
    if (WRAPPERS.has(name)) {
      while (index < words.length && words[index].startsWith('-')) index++;
      continue;
    }
    if (['sh', 'bash', 'zsh', 'dash', 'ksh'].includes(name)) {
      const scriptFlag = words.findIndex((word, position) => position >= index && /^-[a-z]*c[a-z]*$/.test(word));
      if (scriptFlag >= 0) return bashCommandGroup(words[scriptFlag + 1], depth + 1);
    }
    // Do not leak arguments, paths or inline scripts into the context snapshot.
    return /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/.test(name) ? name : 'Unknown command';
  }
  return 'Unknown command';
}
