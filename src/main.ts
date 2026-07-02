/**
 * main.ts: CLI entry point — presents a menu to choose which scenario to run.
 * Usage: npm run dev
 */

import * as readline from 'readline';
import * as dotenv from 'dotenv';
import { OrchestratorEngine } from './orchestrator/OrchestratorEngine';
import { ScenarioType } from './shared/types/WorkflowTypes';
import { CLI_COLORS } from './shared/constants/WorkflowConstants';

dotenv.config();

async function main(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(`
${CLI_COLORS.CYAN}╔══════════════════════════════════════════════════════════╗
║         AGENTIC SDLC ORCHESTRATOR — URL SHORTENER        ║
╚══════════════════════════════════════════════════════════╝${CLI_COLORS.RESET}

Select a scenario to run:

  ${CLI_COLORS.GREEN}[1]${CLI_COLORS.RESET} Greenfield  — Build URL shortener from scratch
  ${CLI_COLORS.YELLOW}[2]${CLI_COLORS.RESET} Brownfield  — Add custom alias support to existing service
  ${CLI_COLORS.MAGENTA}[3]${CLI_COLORS.RESET} Ambiguous   — "Make it more reliable" (handles ambiguity)
  ${CLI_COLORS.DIM}[q]${CLI_COLORS.RESET} Quit
`);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  rl.question('Choice: ', async (answer) => {
    rl.close();

    const scenarioMap: Record<string, ScenarioType> = {
      '1': ScenarioType.GREENFIELD,
      '2': ScenarioType.BROWNFIELD,
      '3': ScenarioType.AMBIGUOUS,
    };

    const scenarioType = scenarioMap[answer.trim()];
    if (!scenarioType) {
      // eslint-disable-next-line no-console
      console.log('Exiting.');
      return;
    }

    const requirementMap: Record<ScenarioType, string> = {
      [ScenarioType.GREENFIELD]: 'Build a URL shortener service with core APIs, analytics, and reliability features.',
      [ScenarioType.BROWNFIELD]: 'Add custom alias support to the existing URL shortener service.',
      [ScenarioType.AMBIGUOUS]: 'Make the URL shortener service more reliable.',
    };

    const engine = new OrchestratorEngine();
    await engine.run({
      requirement: requirementMap[scenarioType],
      scenarioType,
      autoApprove: process.env.AUTO_APPROVE === 'true',
    });
  });
}

main().catch((err: unknown) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
