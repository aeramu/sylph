import { describe, expect, it } from 'vitest';
import { bashCommandGroup } from './bashCommandGroup.ts';

describe('bash command grouping', () => {
  it.each([
    ['npm test', 'npm'],
    ['rg -n "context usage" src | head -20', 'rg'],
    ['grep -R secret .', 'grep'],
    ['/usr/bin/git status --short', 'git'],
    ['"/usr/local/bin/npm" run build', 'npm'],
    ['cd /work && npm test', 'npm'],
    ['cd "/work/my project"; rg pattern .', 'rg'],
    ['# check\ncd /work\nexport NODE_ENV=test\nnpm test', 'npm'],
    ['CI=1 NODE_ENV=test npm test', 'npm'],
    ['env -i CI=1 npm test', 'npm'],
    ['env -u SECRET --chdir /work npm test', 'npm'],
    ['env --unset=SECRET --chdir=/work npm test', 'npm'],
    ['command -- /usr/bin/grep pattern file', 'grep'],
    ['time npm test', 'npm'],
    ['bash -lc "cd /work && npm test"', 'npm'],
    ["sh -c 'rg pattern src'", 'rg'],
    ['git status; npm test; grep foo file', 'git'],
    ['npm test && npm run build', 'npm'],
    ['python3 - <<\'PY\'\nprint("private")\nPY', 'python3'],
    ['cd /work', 'cd'],
    ['echo "npm test"', 'echo'],
    ['', 'Unknown command'],
    ['# only a comment', 'Unknown command'],
    ['env -u SECRET', 'Unknown command'],
    ['npm "unterminated', 'npm'],
    [undefined, 'Unknown command'],
    [{ command: 'npm test' }, 'Unknown command'],
  ])('groups %j as %s', (command, expected) => {
    expect(bashCommandGroup(command)).toBe(expected);
  });

  it('does not expand environment variables or expose arguments in labels', () => {
    expect(bashCommandGroup('npm test --token=private')).toBe('npm');
    expect(bashCommandGroup('grep "$HOME/private" /private/path')).toBe('grep');
  });
});
