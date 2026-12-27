// Per store owner, independent of command and subscription capacity.
// No queue. A disconnected port must not hold a slot past this deadline.
export const queryLimit = 4
export const queryDeadlineMs = 6000
