// The #15 run (see README.md): attaches to the console of the process given and sends it a console event
// (0 CTRL_C_EVENT, 1 CTRL_BREAK_EVENT). Every process on that console gets it, this one included.
// Usage: bun sendConsoleEvent.ts <pid> <event>
import { dlopen } from 'bun:ffi';

const [pid = '0', event = '0'] = process.argv.slice(2);
const kernel32 = dlopen('kernel32.dll', {
  FreeConsole: { args: [], returns: 'i32' },
  AttachConsole: { args: ['u32'], returns: 'i32' },
  SetConsoleCtrlHandler: { args: ['ptr', 'i32'], returns: 'i32' },
  GenerateConsoleCtrlEvent: { args: ['u32', 'u32'], returns: 'i32' },
  GetLastError: { args: [], returns: 'u32' },
}).symbols;

const freed = kernel32.FreeConsole();
const attached = kernel32.AttachConsole(Number(pid));
const attachError = kernel32.GetLastError();
const ignored = kernel32.SetConsoleCtrlHandler(null, 1);
// Written before the event, which ends this process too when it is Ctrl+Break.
process.stdout.write(
  `FreeConsole ${freed}, AttachConsole(${pid}) ${attached} (error ${attachError}), ignore Ctrl+C ${ignored}; `,
);
process.stdout.write(
  `GenerateConsoleCtrlEvent(${event}, 0) ${kernel32.GenerateConsoleCtrlEvent(Number(event), 0)}\n`,
);
await Bun.sleep(3000);
