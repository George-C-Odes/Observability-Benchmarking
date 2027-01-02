import process from 'node:process';
import { describeSource } from './environment.mjs';

// Prints the commit for WRK_SOURCE. The load generator runs in a container without Git, and the
// repository can change before the run is verified, so its state has to be recorded at the start.
const source = describeSource();
if (source) {
  console.log(source);
} else {
  console.error('describe-source: the state of the repository cannot be read');
  process.exitCode = 1;
}
