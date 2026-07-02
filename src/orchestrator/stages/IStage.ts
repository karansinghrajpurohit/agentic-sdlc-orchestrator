/**
 * IStage: contract every SDLC stage must implement.
 *
 * ISP applied: this interface is intentionally minimal — stages only
 * need execute(). Additional capabilities (e.g. rollback support) are
 * added via separate interfaces, not by bloating this one.
 */

import { StageInput, StageOutput } from '../../shared/types/WorkflowTypes';

export interface IStage {
  /** Executes the stage and returns a typed output. Must not throw — wrap errors in output.success = false */
  execute(input: StageInput): Promise<StageOutput>;
}
