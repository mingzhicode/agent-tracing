import { readFileSync, unlinkSync, existsSync } from 'node:fs';
import chalk from 'chalk';
import { getPidFile } from '../dashboard/server.js';

export function runShutdown(): void {
  const pidFile = getPidFile();

  if (!existsSync(pidFile)) {
    console.log(chalk.yellow('No running dashboard found.'));
    return;
  }

  const pid = parseInt(readFileSync(pidFile, 'utf-8').trim(), 10);
  if (isNaN(pid)) {
    console.log(chalk.red('Invalid pid file. Cleaning up.'));
    unlinkSync(pidFile);
    return;
  }

  // Check if process is alive
  try {
    process.kill(pid, 0);
  } catch {
    console.log(chalk.yellow(`Dashboard process (pid: ${pid}) is not running. Cleaning up stale pid file.`));
    unlinkSync(pidFile);
    return;
  }

  // Send SIGTERM for graceful shutdown
  process.kill(pid, 'SIGTERM');
  console.log(chalk.green(`Sent shutdown signal to dashboard (pid: ${pid}).`));

  // Wait for process to exit (up to 5s)
  const start = Date.now();
  const poll = setInterval(() => {
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      // process has exited
    }

    if (!alive) {
      clearInterval(poll);
      // Clean up pid file if the process didn't get to it
      try { if (existsSync(pidFile)) unlinkSync(pidFile); } catch {}
      console.log(chalk.green('Dashboard stopped.'));
      return;
    }

    if (Date.now() - start > 5000) {
      clearInterval(poll);
      console.log(chalk.yellow('Dashboard did not stop within 5s. Forcing kill.'));
      try { process.kill(pid, 'SIGKILL'); } catch {}
      try { if (existsSync(pidFile)) unlinkSync(pidFile); } catch {}
      console.log(chalk.green('Dashboard force-killed.'));
    }
  }, 200);
}
