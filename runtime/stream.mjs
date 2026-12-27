// On the wire, an emission sequence belongs to one connection. It is
// independent of a database version and of the validity of any offered action.
export const streamProtocol = 'kkwari.stream/1'
export const messageLimit = 524288
export const intentLimit = 65536
export const heartbeatMs = 8000
