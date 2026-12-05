// AURORA is served by TalkSasa. Use the same-origin /api route so the
// TalkSasa edge can forward API requests to the internal backend service.
// This keeps customer login, receipts and Tuma payment callbacks off Render.
window.SWASS_API_URL = '/api';
