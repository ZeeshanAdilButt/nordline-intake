// Optional real model adapter. It is OFF by default. The CLI uses it only when you pass
// --real to the run command and have set ANTHROPIC_API_KEY and NORDLINE_MODEL.
// Tests and demos never call the real API. It spends real money, so read it before you use it.
//
// It has the same shape as the stand-in: complete({ box, prompt, input, feedback }) returns
// { output, cost }. The cost is an ESTIMATE from the token counts and your configured prices,
// not a bill. A call that times out is aborted, but it may still be billed. The prompt is sent as the system message. The input and the feedback
// from earlier tries are sent as one JSON message. The answer must be a JSON object.

const URL = 'https://api.anthropic.com/v1/messages';

// pricePerMillion is required: { input, output } in your currency per million tokens. Without
// prices the cost would be reported as zero and the budget could not limit anything.
// A real model cannot guess the shape of its answer. The harness passes the box's output contract (the same one it
// checks the answer against), and it is written into the system message so the model knows every field it must give.
function shapeOf(schema) {
  if (!schema) return '';
  return `\n\nThe JSON object must match this schema exactly, with every required field and no other field:\n${JSON.stringify(schema)}`;
}

export function createAnthropic({ apiKey, model, fetchImpl = fetch, pricePerMillion = {} }) {
  const priced = [pricePerMillion.input, pricePerMillion.output].every((p) => Number.isFinite(p) && p > 0);
  if (!priced) throw new Error('Set the token prices (NORDLINE_PRICE_INPUT and NORDLINE_PRICE_OUTPUT, per million tokens). Real runs need them so the budget can work.');
  if (!apiKey) throw new Error('Set ANTHROPIC_API_KEY to use the real model.');
  if (!model) throw new Error('Set NORDLINE_MODEL to the model name you want to use.');
  return {
    name: model,
    async complete({ prompt, input, feedback = [], signal, schema }) {
      const response = await fetchImpl(URL, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          system: `${prompt}${shapeOf(schema)}\n\nAnswer with one JSON object and nothing else.`,
          messages: [{ role: 'user', content: JSON.stringify({ input, problemsWithYourLastAnswer: feedback }) }],
        }),
      });
      if (!response.ok) throw new Error(`The API answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
      const data = await response.json();
      const text = data.content.map((part) => part.text || '').join('').replace(/^```(?:json)?\s*|\s*```$/g, '');
      const { input_tokens: inTokens, output_tokens: outTokens } = data.usage;
      const cost = (inTokens * pricePerMillion.input + outTokens * pricePerMillion.output) / 1e6;
      let output;
      try { output = JSON.parse(text); } catch { throw new Error(`The answer was not one JSON object: ${text.slice(0, 300)}`); }
      return { output, cost };
    },
  };
}
