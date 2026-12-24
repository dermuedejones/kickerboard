import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ArtError, generateArt } from '../src/art.ts'

test('image generation sends the edited prompt, current model and a trimmed key',async t=>{
  const previous = process.env.OPENAI_IMAGE_MODEL
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_IMAGE_MODEL
    else process.env.OPENAI_IMAGE_MODEL = previous
  })
  delete process.env.OPENAI_IMAGE_MODEL
  const models: string[] = []
  const mock: typeof fetch = async (url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/images/generations')
    const body = JSON.parse(String(options?.body))
    models.push(body.model)
    assert.equal(body.prompt,'Cup under the stars')
    assert.equal(body.output_format,'jpeg')
    assert.equal(body.size,'1536x1024')
    assert.equal(body.n,1)
    assert.equal(options?.method,'POST')
    assert.equal(new Headers(options?.headers).get('authorization'),'Bearer example-only')
    return Response.json({data:[{b64_json:'/9j/2Q=='}]})
  }
  const result = await generateArt('Cup under the stars',' example-only ',mock)
  assert.equal(result,'data:image/jpeg;base64,/9j/2Q==')
  process.env.OPENAI_IMAGE_MODEL = ' custom-model '
  await generateArt('Cup under the stars','example-only',mock)
  assert.deepEqual(models,['gpt-image-2','custom-model'])
})

test('icons use a square PNG with the exact prompt and keep provider details private',async()=>{
  const prompt = '  Grüner Ball\nauf blauem Grund  '
  const result = await generateArt(prompt,' example-only ',async (_,options)=>{
    const body = JSON.parse(String(options?.body))
    assert.equal(body.prompt,prompt)
    assert.equal(body.size,'1024x1024')
    assert.equal(body.output_format,'png')
    assert.equal(new Headers(options?.headers).get('authorization'),'Bearer example-only')
    return Response.json({data:[{b64_json:'iVBORw0KGgo='}]})
  },'icon')
  assert.equal(result,'data:image/png;base64,iVBORw0KGgo=')
  await assert.rejects(generateArt(prompt,'example-only',async()=>Response.json({
    error:{message:'example-only '+prompt}
  },{status:400}),'icon'), (e:unknown)=>{
    assert.ok(e instanceof ArtError)
    assert.match(e.message,/PNG/)
    assert.doesNotMatch(e.message,/example-only|Grüner Ball|JPEG/)
    return true
  })
})

test('provider errors identify model, auth, billing, moderation and access problems without reflecting private messages',async()=>{
  for (const [status,error,expected] of [
    [400,{type:'image_generation_user_error',param:'model',code:'invalid_value',message:"The model 'gpt-image-1' does not exist."},/OPENAI_IMAGE_MODEL/],
    [400,{code:'billing_hard_limit_reached'},/Guthaben/],
    [400,{code:'content_policy_violation'},/Bildbeschreibung/],
    [403,{message:'Your organization must be verified to use this model.'},/verifizierte Organisation/],
    [403,{},/Schreibberechtigung/],
    [401,{},/abgelehnt/],
    [429,{code:'insufficient_quota'},/Guthaben/],
    [429,{},/Limit/],
    [500,{},/vorübergehend/],
  ] as const) {
    await assert.rejects(generateArt('Prompt','test', async ()=>Response.json({
      error:{...error,message:('message' in error ? error.message : '')+' private provider details'}
    },{status})),(e:unknown)=>{
      assert.ok(e instanceof ArtError)
      assert.match(e.message, expected)
      assert.doesNotMatch(e.message,/private provider details/)
      return true
    })
  }
})

test('timeouts, unavailable network and malformed image responses have distinct safe messages',async()=>{
  await assert.rejects(generateArt('Prompt','test',async()=>{throw new DOMException('private','TimeoutError')}),/Zeitlimit/)
  await assert.rejects(generateArt('Prompt','test',async()=>{throw new TypeError('private')}),/HTTPS-Proxy/)
  await assert.rejects(generateArt('Prompt','test',async()=>Response.json({data:[{}]})),/Bilddaten/)
})
