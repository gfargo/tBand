#!/usr/bin/env node
import { runBin } from '@gfargo/tsoundkit/cli'

// The command line reads and checks its flags, then whether it has the
// terminal it needs (see cli.tsx), so a mistyped flag in a script is named
// as such.
await runBin(async () => import('./cli.js'))
