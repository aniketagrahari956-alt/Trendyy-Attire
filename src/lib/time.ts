// Server components render once per request, so reading the clock here is intended.
export const nowMs = () => Date.now();
