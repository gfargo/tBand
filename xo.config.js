import eslintConfigXoReact from 'eslint-config-xo-react'

/**
@type {import('xo').FlatXoConfig}
*/
const xoConfig = [
  {
    ignores: ['dist', '**/*.md'],
  },
  ...eslintConfigXoReact({ space: true }),
  {
    // Prettier formats the code (see `yarn lint`), so xo only checks logic.
    prettier: 'compat',
    space: true,
    semicolon: false,
    rules: {
      'unicorn/filename-case': 'off',
      '@stylistic/no-mixed-operators': 'off',
      '@stylistic/jsx-tag-spacing': 'off',
      'unicorn/consistent-boolean-name': 'off',
      'unicorn/consistent-class-member-order': 'off',
      // Tests are written in src/test and run from dist/test.
      'ava/no-ignored-test-files': 'off',
      // Keys, tracks and lanes are fixed grids, so an index is an identity.
      '@eslint-react/no-array-index-key': 'off',
      // Outputs expose their kind and name as plain readonly fields.
      '@typescript-eslint/class-literal-property-style': 'off',
    },
  },
  {
    // The screen and its input handler are long but flat.
    files: [
      'src/ui/app.tsx',
      'src/ui/controls.ts',
      'src/convert/converter.ts',
      'src/cli.tsx',
    ],
    rules: { complexity: ['error', 40] },
  },
  {
    // Noise generators, WAV encoding and the MIDI readers work on bits and
    // bytes.
    files: [
      'src/audio/**',
      'src/convert/midi-file.ts',
      'src/test/midi-file.ts',
      'src/test/midi-import.test.tsx',
      'src/drums/synth.ts',
      'src/analysis/fft.ts',
      // The oscillators' noise comes from a xorshift generator.
      'src/engine/units.ts',
    ],
    rules: { 'no-bitwise': 'off' },
  },
  {
    // Kits are listed under their display names, which are capitalized.
    files: ['src/sounds/library.ts'],
    rules: { '@typescript-eslint/naming-convention': 'off' },
  },
  {
    // Shared fakes live next to the tests; they hold no tests of their own.
    files: ['src/test/**'],
    rules: {
      // Fake terminal streams mirror Node's tty API: isTTY and no-op methods.
      '@typescript-eslint/naming-convention': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      'node-test/no-import-test-files': 'off',
      // Fake child processes mirror Node's EventEmitter-based API.
      'unicorn/prefer-event-target': 'off',
    },
  },
]

export default xoConfig
