import {getAI,getGenerativeModel} from 'firebase/ai';

export async function reply(app,{system,prompt}) {
  const model=getGenerativeModel(getAI(app),{model:'gemini-3.5-flash-lite',
    systemInstruction:system,generationConfig:{temperature:0.35,maxOutputTokens:1024}});
  return (await model.generateContent(prompt)).response.text().trim();
}
export async function speak(app,text,context) {
  const model=getGenerativeModel(getAI(app),{model:'gemini-3.8-flash-tts',
    generationConfig:{responseModalities:['AUDIO'],
      speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'Kore'}}}}});
  const response=(await model.generateContent(text)).response;
  const part=response.candidates?.[0]?.content.parts.find(p=>p.inlineData?.mimeType.startsWith('audio/'));
  const bytes=Uint8Array.from(atob(part.inlineData.data),c=>c.charCodeAt(0));
  if(String.fromCharCode(...bytes.slice(0,4))==='RIFF') return context.decodeAudioData(bytes.buffer);
  const pcm=new DataView(bytes.buffer);
  const buffer=context.createBuffer(1,bytes.length/2,24000);
  const output=buffer.getChannelData(0);
  for(let i=0;i<output.length;i++) output[i]=pcm.getInt16(i*2,true)/32768;
  return buffer;
}
