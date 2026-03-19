import { NextRequest, NextResponse } from 'next/server';

// Convert raw PCM audio data to WAV format
// Gemini TTS returns 24kHz, 16-bit, mono PCM audio
function pcmToWav(pcmBase64: string): string {
  const pcmData = Buffer.from(pcmBase64, 'base64');
  
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmData.length;
  const headerSize = 44;
  const fileSize = headerSize + dataSize - 8;

  const wavBuffer = Buffer.alloc(headerSize + dataSize);

  // RIFF header
  wavBuffer.write('RIFF', 0);
  wavBuffer.writeUInt32LE(fileSize, 4);
  wavBuffer.write('WAVE', 8);

  // fmt subchunk
  wavBuffer.write('fmt ', 12);
  wavBuffer.writeUInt32LE(16, 16); // Subchunk1Size (16 for PCM)
  wavBuffer.writeUInt16LE(1, 20); // AudioFormat (1 for PCM)
  wavBuffer.writeUInt16LE(numChannels, 22);
  wavBuffer.writeUInt32LE(sampleRate, 24);
  wavBuffer.writeUInt32LE(byteRate, 28);
  wavBuffer.writeUInt16LE(blockAlign, 32);
  wavBuffer.writeUInt16LE(bitsPerSample, 34);

  // data subchunk
  wavBuffer.write('data', 36);
  wavBuffer.writeUInt32LE(dataSize, 40);
  pcmData.copy(wavBuffer, 44);

  return wavBuffer.toString('base64');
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
    console.log('[v0] API key configured:', !!apiKey);
    
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Gemini API key not configured' },
        { status: 500 }
      );
    }

    // Call Google Gemini TTS API
    // Using gemini-2.5-flash-preview-tts model with Kore voice (clear, professional)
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
              parts: [
                {
                  text: text,
                }
              ]
            }
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Kore', // Clear, professional voice suitable for German language
                }
              }
            }
          }
        }),
      }
    );

    console.log('[v0] Gemini API response status:', response.status);

    if (!response.ok) {
      const errorData = await response.json();
      console.error('[v0] Gemini TTS API error:', JSON.stringify(errorData));
      
      const errorMessage = errorData?.error?.message || 'Failed to generate speech';
      return NextResponse.json(
        { error: errorMessage },
        { status: response.status }
      );
    }

    const data = await response.json();
    console.log('[v0] Gemini API response received, has candidates:', !!data?.candidates);
    
    const audioData = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    const mimeType = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.mimeType;
    
    console.log('[v0] Audio mime type from API:', mimeType);
    
    if (!audioData) {
      console.error('[v0] No audio data in Gemini response:', JSON.stringify(data));
      return NextResponse.json(
        { error: 'No audio data received from TTS service' },
        { status: 500 }
      );
    }

    // Convert raw PCM to WAV format for browser playback
    // Gemini TTS returns raw PCM audio (24kHz, 16-bit, mono)
    const wavBase64 = pcmToWav(audioData);
    const audioUrl = `data:audio/wav;base64,${wavBase64}`;

    console.log('[v0] Audio generated successfully, size:', wavBase64.length);

    return NextResponse.json({ audioUrl });
  } catch (error) {
    console.error('[v0] TTS error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
