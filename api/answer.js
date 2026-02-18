export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { questionText, lectureNotesText, isChunked, chunkIndex, totalChunks, fromPhoto } = req.body;

  if (!questionText) {
    return res.status(400).json({ error: 'questionText is required' });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    let prompt = '';

    if (lectureNotesText) {
      if (isChunked) {
        // Chunked request
        prompt = `You have part of a student's lecture notes. Check if this section contains information relevant to the Kahoot question. If it does, answer the question. If not, say "NOT IN THIS SECTION".

LECTURE NOTES (Part ${chunkIndex + 1}/${totalChunks}):
${lectureNotesText}

KAHOOT QUESTION:
${questionText}

If relevant: Answer in ONE SHORT LINE (e.g., "B - Paris"). If not relevant: Say "NOT IN THIS SECTION"`;
      } else {
        // Regular request with lecture notes
        const maxChunkSize = 12000;
        
        if (lectureNotesText.length > maxChunkSize) {
          // Too large - return error suggesting chunking
          return res.status(400).json({ 
            error: 'Lecture notes too long',
            requiresChunking: true,
            maxChunkSize 
          });
        }

        prompt = `You have access to the student's lecture notes. Use them to answer the Kahoot question accurately.

LECTURE NOTES:
${lectureNotesText}

KAHOOT QUESTION (from screen):
${questionText}

Rules:
- If the question includes multiple choice options (A, B, C, D or 1, 2, 3, 4), give your answer as the letter/number and the answer (e.g. "B - Paris" or "2 - Photosynthesis").
- If only the question is given with no answer options visible, answer the question directly in one short line based on the lecture notes (e.g. "Paris" or "Photosynthesis"). Do NOT say you need answer choices—just answer the question.
- Keep your response to ONE SHORT LINE. Nothing else.`;
      }
    } else if (fromPhoto) {
      // From photo: answer the question even if no A/B/C/D options are present
      prompt = `The following text was extracted from a photo of a quiz or Kahoot screen. Answer the question.

${questionText}

Rules:
- If the text includes multiple choice options (A, B, C, D or 1, 2, 3, 4), give your answer as the letter/number and the answer (e.g. "B - Paris" or "2 - Photosynthesis").
- If only the question is given with no answer options visible, answer the question directly in one short line (e.g. "Paris" or "Photosynthesis"). Do NOT say you need answer choices—just answer the question.
- Keep your response to ONE SHORT LINE. Nothing else.`;
    } else {
      // No lecture notes, not from photo
      prompt = `Read this Kahoot question and answer in ONE SHORT LINE ONLY.

${questionText}

Format: Just the answer choice letter/number and answer text. Example: "B - Paris" or "2 - Photosynthesis". Nothing else.`;
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: isChunked ? 500 : 1000,
        messages: [{
          role: 'user',
          content: prompt
        }]
      })
    });

    if (!response.ok) {
      const errorData = await response.text();
      throw new Error(`Anthropic API error: ${response.status} - ${errorData}`);
    }

    const data = await response.json();

    if (data.content && data.content[0]) {
      return res.status(200).json({ answer: data.content[0].text });
    } else {
      throw new Error('No response from AI');
    }
  } catch (error) {
    console.error('API error:', error);
    return res.status(500).json({ 
      error: error.message || 'Failed to get AI answer' 
    });
  }
}
