import { NextRequest, NextResponse } from 'next/server';

// Create WAV header for raw PCM audio
// Gemini TTS returns audio/L16;codec=pcm;rate=24000 (24kHz, 16-bit linear PCM, mono)
function createWavHeader(dataSize: number): Buffer {
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const headerSize = 44;

  const header = Buffer.alloc(headerSize);

  // RIFF chunk descriptor
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);

  // fmt sub-chunk
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size for PCM
  header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);

  // data sub-chunk
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return header;
}

export async function POST(request: NextRequest) {
  try {
    const { text } = await request.json();

    console.log('[v0] TTS API called with text length:', text?.length);

    if (!text || typeof text !== 'string') {
      return NextResponse.json(
        { error: 'Missing or invalid text parameter' },
        { status: 400 }
      );
    }

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    console.log('[v0] API key configured:', !!apiKey, 'key starts with:', apiKey?.substring(0, 5));
    
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Gemini API key not configured. Please add GOOGLE_GENERATIVE_AI_API_KEY in Settings > Vars.' },
        { status: 500 }
      );
    }

    // Call Google Gemini TTS API
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent',
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text }]
            }
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Kore'
                }
              }
            }
          }
        }),
      }
    );

    console.log('[v0] Gemini API response status:', response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[v0] Gemini TTS API error:', errorText);
      
      try {
        const errorData = JSON.parse(errorText);
        const errorMessage = errorData?.error?.message || 'Failed to generate speech';
        return NextResponse.json({ error: errorMessage }, { status: response.status });
      } catch {
        return NextResponse.json({ error: 'Failed to generate speech' }, { status: response.status });
      }
    }

    const data = await response.json();
    console.log('[v0] Gemini response has candidates:', !!data?.candidates);
    
    const inlineData = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    const audioBase64 = inlineData?.data;
    const mimeType = inlineData?.mimeType;
    
    console.log('[v0] Audio mime type:', mimeType);
    console.log('[v0] Audio data length:', audioBase64?.length);
    
    if (!audioBase64) {
      console.error('[v0] No audio data in response');
      return NextResponse.json(
        { error: 'No audio data received from TTS service' },
        { status: 500 }
      );
    }

    // Decode the base64 PCM audio data
    const pcmData = Buffer.from(audioBase64, 'base64');
    console.log('[v0] PCM data size:', pcmData.length, 'bytes');
    
    // Create WAV header and combine with PCM data
    const wavHeader = createWavHeader(pcmData.length);
    const wavBuffer = Buffer.concat([wavHeader, pcmData]);
    
    // Return as base64 data URL for the client
    const wavBase64 = wavBuffer.toString('base64');
    const audioUrl = `data:audio/wav;base64,${wavBase64}`;

    console.log('[v0] WAV file created, total size:', wavBuffer.length, 'bytes');

    return NextResponse.json({ audioUrl });
  } catch (error) {
    console.error('[v0] TTS error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
