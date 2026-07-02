import { RetryPolicy } from '../../../src/orchestrator/resilience/RetryPolicy';
import { StageExecutionError } from '../../../src/shared/errors/OrchestratorError';
import { StageId } from '../../../src/shared/types/WorkflowTypes';

describe('RetryPolicy', () => {
  const nodeId = 'test-node';
  const stageId = StageId.IMPLEMENTATION;

  it('returns the result immediately on first-attempt success', async () => {
    const policy = new RetryPolicy(3, 0);
    const operation = jest.fn().mockResolvedValue('success');

    const { result, retriesUsed } = await policy.execute(nodeId, stageId, operation);

    expect(result).toBe('success');
    expect(retriesUsed).toBe(0);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('retries and succeeds on the second attempt', async () => {
    const policy = new RetryPolicy(3, 0);
    const operation = jest
      .fn()
      .mockRejectedValueOnce(new Error('transient error'))
      .mockResolvedValue('success');

    const { result, retriesUsed } = await policy.execute(nodeId, stageId, operation);

    expect(result).toBe('success');
    expect(retriesUsed).toBe(1);
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('throws StageExecutionError after exhausting all retries', async () => {
    const policy = new RetryPolicy(2, 0);
    const operation = jest.fn().mockRejectedValue(new Error('persistent error'));

    await expect(policy.execute(nodeId, stageId, operation)).rejects.toThrow(StageExecutionError);
    expect(operation).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });

  it('calls the onRetry callback on each retry', async () => {
    const policy = new RetryPolicy(2, 0);
    const operation = jest
      .fn()
      .mockRejectedValueOnce(new Error('fail 1'))
      .mockRejectedValueOnce(new Error('fail 2'))
      .mockResolvedValue('ok');

    const onRetry = jest.fn();
    await policy.execute(nodeId, stageId, operation, onRetry);

    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('wraps the original error in StageExecutionError with retry count', async () => {
    const policy = new RetryPolicy(1, 0);
    const originalError = new Error('original failure');
    const operation = jest.fn().mockRejectedValue(originalError);

    try {
      await policy.execute(nodeId, stageId, operation);
    } catch (err) {
      expect(err).toBeInstanceOf(StageExecutionError);
      expect((err as StageExecutionError).retriesAttempted).toBe(1);
    }
  });
});
