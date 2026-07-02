/**
 * CliApprovalGate: interactive terminal-based human approval checkpoint.
 *
 * Implements IApprovalGate for production runs.
 * Presents the stage summary and waits for engineer input before proceeding.
 * This is what makes the system "controlled autonomy" rather than fully autonomous.
 */

import * as readline from 'readline';
import { IApprovalGate, ApprovalRequest, ApprovalResponse } from './IApprovalGate';
import { ApprovalDecision } from '../../shared/types/WorkflowTypes';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export class CliApprovalGate implements IApprovalGate {
  public async requestApproval(request: ApprovalRequest): Promise<ApprovalResponse> {
    this.printApprovalBanner(request);

    const decision = await this.promptDecision();
    const comment = decision !== ApprovalDecision.APPROVED
      ? await this.promptComment()
      : undefined;

    return {
      decision,
      decidedBy: 'engineer (cli)',
      decidedAt: new Date().toISOString(),
      comment,
    };
  }

  private printApprovalBanner(request: ApprovalRequest): void {
    const border = '─'.repeat(60);
    // eslint-disable-next-line no-console
    console.log(`\n${CLI_COLORS.YELLOW}${border}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.YELLOW}${CLI_COLORS.BRIGHT}  APPROVAL REQUIRED${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.YELLOW}${border}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`  Stage   : ${CLI_COLORS.BRIGHT}${request.stageId}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`  Priority: ${this.priorityColor(request.priority)}${request.priority}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`  Action  : ${request.description}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.YELLOW}${border}${CLI_COLORS.RESET}\n`);
  }

  private async promptDecision(): Promise<ApprovalDecision> {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    return new Promise((resolve) => {
      rl.question(
        `  ${CLI_COLORS.BRIGHT}[A]pprove / [R]eject / [D]efer?${CLI_COLORS.RESET} `,
        (answer) => {
          rl.close();
          const normalized = answer.trim().toLowerCase();
          if (normalized === 'a' || normalized === 'approve') {
            resolve(ApprovalDecision.APPROVED);
          } else if (normalized === 'd' || normalized === 'defer') {
            resolve(ApprovalDecision.DEFERRED);
          } else {
            resolve(ApprovalDecision.REJECTED);
          }
        },
      );
    });
  }

  private async promptComment(): Promise<string> {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    return new Promise((resolve) => {
      rl.question(`  Reason (optional): `, (answer) => {
        rl.close();
        resolve(answer.trim() || 'No reason provided');
      });
    });
  }

  private priorityColor(priority: string): string {
    if (priority === 'CRITICAL') return CLI_COLORS.RED;
    if (priority === 'HIGH') return CLI_COLORS.YELLOW;
    return CLI_COLORS.CYAN;
  }
}
