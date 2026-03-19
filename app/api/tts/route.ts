import { NextRequest, NextResponse } from 'next/server';

// In-memory cache for generated audio (text hash -> audio data)
const audioCache = new Map<string, string>();

// Simple hash function for cache keys
function hashText(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return hash.toString(36);
}

export async function POST(request: NextRequest) {
  try {
    const { text } = await request.json();

    if (!text || typeof text !== 'string') {
      return NextResponse.json(
        { error: 'Missing or invalid text parameter' },
        { status: 400 }
      );
    }

    // Check cache first
    const cacheKey = hashText(text);
    const cachedAudio = audioCache.get(cacheKey);
    if (cachedAudio) {
      return NextResponse.json({ 
        pcmBase64: cachedAudio, 
        sampleRate: 24000,
        cached: true 
      });
    }

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    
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

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Gemini TTS API error:', errorText);
      
      try {
        const errorData = JSON.parse(errorText);
        const errorMessage = errorData?.error?.message || 'Failed to generate speech';
        return NextResponse.json({ error: errorMessage }, { status: response.status });
      } catch {
        return NextResponse.json({ error: 'Failed to generate speech' }, { status: response.status });
      }
    }

    const data = await response.json();
    
    const inlineData = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    const audioBase64 = inlineData?.data;
    
    if (!audioBase64) {
      return NextResponse.json(
        { error: 'No audio data received from TTS service' },
        { status: 500 }
      );
    }

    // Cache the raw PCM data
    audioCache.set(cacheKey, audioBase64);

    // Return raw PCM data - client will handle conversion
    return NextResponse.json({ 
      pcmBase64: audioBase64, 
      sampleRate: 24000,
      cached: false 
    });
  } catch (error) {
    console.error('TTS error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
