import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { buildBusyTwiml, buildHandoffTwiml, buildTwiml, isValidTwilioSignature, twilioSignature } from "../src/twiml.ts";

const voice = loadConfig({}).voice;

test("genera ConversationRelay con los atributos configurados", () => {
  const xml = buildTwiml("wss://demo.example/ws", voice);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?><Response><Connect><ConversationRelay url="wss:\/\/demo\.example\/ws"/);
  for (const attribute of ['language="es-MX"', 'ttsProvider="Amazon"', 'voice="Mia-Neural"', 'transcriptionProvider="Deepgram"']) {
    assert.ok(xml.includes(attribute), attribute);
  }
});

test("incluye el atributo action en Connect cuando se indica actionUrl", () => {
  const xml = buildTwiml("wss://demo.example/ws", voice, { actionUrl: "https://demo.example/twiml/handoff?a=1&b=2" });
  assert.match(
    xml,
    /^<\?xml version="1\.0" encoding="UTF-8"\?><Response><Connect action="https:\/\/demo\.example\/twiml\/handoff\?a=1&amp;b=2"><ConversationRelay /,
  );
});

test("buildHandoffTwiml marca el número de la tienda solo cuando HandoffData viene de transfer_to_human", () => {
  const handoffData = JSON.stringify({ callSid: "CA1", sessionId: "VX1", reason: "El cliente pidió hablar con una persona." });
  assert.equal(
    buildHandoffTwiml("+584141234567", handoffData),
    '<?xml version="1.0" encoding="UTF-8"?><Response><Dial>+584141234567</Dial></Response>',
  );
  const hangup = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
  assert.equal(buildHandoffTwiml(undefined, handoffData), hangup);
  assert.equal(buildHandoffTwiml("+584141234567", undefined), hangup);
  assert.equal(buildHandoffTwiml("+584141234567", ""), hangup);
  assert.equal(buildHandoffTwiml("+584141234567", "{}"), hangup);
  assert.equal(buildHandoffTwiml("+584141234567", JSON.stringify({ reason: "   " })), hangup);
  assert.equal(buildHandoffTwiml("+584141234567", "no-es-json"), hangup);
});

test("buildBusyTwiml responde con mensaje cortés y cuelga sin abrir ConversationRelay", () => {
  const spanish = buildBusyTwiml({ language: "es-MX" });
  assert.match(spanish, /<Say language="es-MX" voice="Polly\.Mia-Neural">.*ocupada.*<\/Say><Hangup\/>/);
  assert.doesNotMatch(spanish, /ConversationRelay/);

  const english = buildBusyTwiml({ language: "en-US" });
  assert.match(english, /<Say language="en-US" voice="Polly\.Joanna-Neural">.*busy.*<\/Say><Hangup\/>/);
});

test("escapa los caracteres especiales de XML", () => {
  const xml = buildTwiml("wss://demo.example/ws?a=1&b=2", { ...voice, welcomeGreeting: `<Hola> "tú" & 'yo'` });
  assert.ok(xml.includes('url="wss://demo.example/ws?a=1&amp;b=2"'));
  assert.ok(xml.includes('welcomeGreeting="&lt;Hola&gt; &quot;tú&quot; &amp; &apos;yo&apos;"'));
});

test("exige una URL wss://", () => {
  assert.throws(() => buildTwiml(undefined, voice), /PUBLIC_WSS_URL/);
  assert.throws(() => buildTwiml("https://demo.example/ws", voice), /wss:\/\//);
});

test("la firma coincide con el ejemplo publicado por Twilio", () => {
  const url = "https://example.com/myapp.php?foo=1&bar=2";
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+14158675310", Digits: "1234", From: "+14158675310", To: "+18005551212" };
  const signature = "L/OH5YylLD5NRKLltdqwSvS0BnU=";
  assert.equal(twilioSignature("12345", url, params), signature);
  assert.ok(isValidTwilioSignature("12345", signature, url, params));
  assert.ok(!isValidTwilioSignature("12345", signature, url, { ...params, Digits: "9" }));
  assert.ok(!isValidTwilioSignature("otro", signature, url, params));
  assert.ok(!isValidTwilioSignature("12345", undefined, url, params));
});

test("declara español e inglés para poder cambiar de idioma en la llamada", () => {
  const spanish = '<Language code="es-MX" ttsProvider="Amazon" voice="Mia-Neural" transcriptionProvider="Deepgram"/>';
  const english = '<Language code="en-US" ttsProvider="Amazon" voice="Joanna-Neural" transcriptionProvider="Deepgram"/>';
  const languages = (language: string) => {
    const xml = buildTwiml("wss://demo.example/ws", { ...voice, language });
    return /<ConversationRelay [^>]*[^/]>(.*)<\/ConversationRelay><\/Connect><\/Response>$/.exec(xml)?.[1];
  };
  assert.equal(languages("es-MX"), `<Language code="es-MX"/>${english}`);
  assert.equal(languages("en-US"), `${spanish}<Language code="en-US"/>`);
  assert.equal(languages("es-ES"), spanish + english);
});
