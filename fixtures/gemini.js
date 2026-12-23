// Stands in for the Gemini API: every readable photo shows the same sofa and dining table,
// as in the AI server's PIPELINE_MODE=fake. Requests that Gemini would refuse are refused.

const objects = [
  { label: 'sofa', box_2d: [400, 50, 900, 550], confidence: 1, width_cm: 200, depth_cm: 90, height_cm: 85 },
  { label: 'dining_table', box_2d: [350, 550, 850, 950], confidence: 1, width_cm: 160, depth_cm: 90, height_cm: 75 },
];

function reply(r, status, body) {
  r.headersOut['Content-Type'] = 'application/json';
  r.return(status, JSON.stringify(body));
}

const refuse = (r, code, message) => reply(r, code, { error: { code, message } });

// '/9j/' is the Base64 form of the first three bytes of any JPEG file.
const isJpeg = part => part.inlineData && part.inlineData.data.startsWith('/9j/');
const hasJpeg = body => body.contents.some(content => content.parts.some(isJpeg));

function generateContent(r) {
  if (!r.headersIn['x-goog-api-key']) return refuse(r, 403, 'API key is missing');
  if (!hasJpeg(JSON.parse(r.requestText))) return refuse(r, 400, 'Unable to process input image');
  reply(r, 200, {
    candidates: [{
      finishReason: 'STOP',
      content: { role: 'model', parts: [{ text: JSON.stringify({ objects }) }] },
    }],
  });
}

export default { generateContent };
