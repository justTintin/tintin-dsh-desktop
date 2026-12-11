// TinTin channel composition entry. The build emits it as lib/main.js — the name package.json
// "main", the shell's relaunch arguments and the packaging verifiers all use. The hook module
// installs the channel-only main-process capabilities as soon as it loads, then the bootstrap
// starts the application. The rest of src/ is Beta's derivation plus the overlays the channel
// declares in tintin-overlays/ (scripts/tintin-channel.mjs, docs/tintin-iron-rules.md).

import './tintin/main-hook.ts'
import './main.ts'
