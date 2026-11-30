import { EventEmitter } from 'node:events';
import { logger } from './utils/logger';

/**
 * In-process events between modules.
 *
 * Services announce what happened ("a unit was dispatched", "a batch
 * finished") and other parts react, e.g. the vehicle simulation starts
 * moving the unit and the Supervisor Agent re-checks recommendations.
 * This keeps modules from importing each other in circles.
 * (Not to be confused with Socket.IO events, which go to the browsers.)
 */
export interface AppEvents {
  /** Something changed that may need new unit recommendations (Supervisor Agent re-check). */
  'recheck:requested': { reason: string };
  /** A unit was sent to an incident (or to the next stop of its trip). */
  'unit:dispatched': { resourceId: number; incidentId: number };
  /** A person confirmed the unit has arrived on scene. */
  'unit:arrived': { resourceId: number; incidentId: number };
  /** A unit has no job any more (incident resolved, redirected...). */
  'unit:freed': { resourceId: number };
  /** A road blockage incident was created or got more reports. */
  'blockage:reported': { incidentId: number };
}

type Name = keyof AppEvents;

const emitter = new EventEmitter();

export function emitEvent<N extends Name>(name: N, payload: AppEvents[N]) {
  emitter.emit(name, payload);
}

/** Listeners may be async; their errors are logged instead of crashing the server. */
export function onEvent<N extends Name>(name: N, listener: (payload: AppEvents[N]) => unknown) {
  emitter.on(name, (payload: AppEvents[N]) => {
    Promise.resolve()
      .then(() => listener(payload))
      .catch((error) => logger.error(`Handling the "${name}" event failed`, error));
  });
}
