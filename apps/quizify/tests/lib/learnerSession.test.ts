import { learnerToken, exchangeLogin, forgetToken, silentLearnerEmail, useSignInPrompt } from '@/lib/learnerSession';
import { AuthError } from '@/lib/llm/errors';

const token = `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 }))}.sig`;
const emailToken = `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900, email: 'learner@example.com' }))}.sig`;
const fetchAuth = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchAuth.mockReset());
  forgetToken(token);
  useSignInPrompt.setState({ open: false });
});

it('prompts on the first signed-out action without contacting the model', async () => {
  fetchAuth.mockResolvedValue(new Response(null, { status: 401 }));
  await expect(learnerToken()).rejects.toThrow(AuthError);
  expect(useSignInPrompt.getState().open).toBe(true);
  expect(fetchAuth).toHaveBeenCalledTimes(1);
  expect(fetchAuth).toHaveBeenCalledWith('https://auth.hasit.in/refresh/quizify',
    expect.objectContaining({ credentials: 'include', method: 'POST' }));
});

it('shares one refresh across parallel actions and caches the access token', async () => {
  fetchAuth.mockResolvedValue(Response.json({ accessToken: token }));
  expect(await Promise.all([learnerToken(), learnerToken()])).toEqual([token, token]);
  expect(await learnerToken()).toBe(token);
  expect(fetchAuth).toHaveBeenCalledTimes(1);
});

it('silent identity check returns null signed-out without opening the prompt', async () => {
  fetchAuth.mockResolvedValue(new Response(null, { status: 401 }));
  await expect(silentLearnerEmail()).resolves.toBeNull();
  expect(useSignInPrompt.getState().open).toBe(false);
  // A subsequent real action still prompts.
  await expect(learnerToken()).rejects.toThrow(AuthError);
  expect(useSignInPrompt.getState().open).toBe(true);
});

it('silent identity check returns the signed-in email and caches it', async () => {
  fetchAuth.mockResolvedValue(Response.json({ accessToken: emailToken }));
  await expect(silentLearnerEmail()).resolves.toBe('learner@example.com');
  await expect(silentLearnerEmail()).resolves.toBe('learner@example.com');
  expect(fetchAuth).toHaveBeenCalledTimes(1);
});

it('exchanges a callback code with the broker and uses the resulting access token', async () => {
  fetchAuth.mockResolvedValue(Response.json({ accessToken: token }));
  await exchangeLogin('one-time-code');
  expect(await learnerToken()).toBe(token);
  expect(fetchAuth).toHaveBeenCalledTimes(1);
  expect(fetchAuth).toHaveBeenCalledWith('https://auth.hasit.in/exchange', expect.objectContaining({
    credentials: 'include', method: 'POST', body: JSON.stringify({ code: 'one-time-code' }),
  }));
});
