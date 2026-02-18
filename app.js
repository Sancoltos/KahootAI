// Set up PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const video = document.getElementById('video');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const capturedPhoto = document.getElementById('capturedPhoto');
const startBtn = document.getElementById('startBtn');
const captureBtn = document.getElementById('captureBtn');
const retakeBtn = document.getElementById('retakeBtn');
const stopBtn = document.getElementById('stopBtn');
const statusDiv = document.getElementById('status');
const resultDiv = document.getElementById('result');
const overlay = document.getElementById('overlay');
const pdfInput = document.getElementById('pdfInput');
const uploadSection = document.getElementById('uploadSection');
const fileInfo = document.getElementById('fileInfo');

let stream = null;
let isProcessing = false;
let lectureNotesText = null;
let capturedImageData = null;

// Handle PDF upload
pdfInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  
  fileInfo.textContent = 'Reading PDF...';
  fileInfo.className = 'file-info';
  
  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    
    let fullText = '';
    
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map(item => item.str).join(' ');
      fullText += pageText + '\n\n';
    }
    
    lectureNotesText = fullText.trim();
    
    uploadSection.classList.add('has-file');
    fileInfo.textContent = `✓ Loaded: ${file.name} (${pdf.numPages} pages)`;
    fileInfo.className = 'file-info success';
    
    console.log('Lecture notes loaded:', lectureNotesText.substring(0, 200) + '...');
    showStatus(`Lecture notes loaded! AI will use this context.`, 'success');
    
  } catch (error) {
    fileInfo.textContent = '✗ Error reading PDF: ' + error.message;
    fileInfo.className = 'file-info';
    console.error('PDF error:', error);
  }
});

// Start camera
startBtn.addEventListener('click', async () => {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'environment', // Use back camera on mobile
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      }
    });
    
    video.srcObject = stream;
    overlay.style.display = 'none';
    
    startBtn.disabled = true;
    captureBtn.disabled = false;
    stopBtn.disabled = false;
    
    showStatus('Camera ready! Point at Kahoot screen', 'success');
  } catch (error) {
    showStatus('Error accessing camera: ' + error.message, 'error');
    console.error('Camera error:', error);
  }
});

// Capture photo and analyze (combined)
captureBtn.addEventListener('click', async () => {
  if (isProcessing) return;
  
  isProcessing = true;
  captureBtn.disabled = true;
  resultDiv.innerHTML = '';
  
  showStatus('Capturing photo...', 'info');
  
  // Set canvas size to video size
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  
  // Draw video frame to canvas
  ctx.drawImage(video, 0, 0);
  
  // Get image data
  capturedImageData = canvas.toDataURL('image/png');
  
  // Display captured photo
  capturedPhoto.src = capturedImageData;
  capturedPhoto.style.display = 'block';
  video.style.display = 'none';
  
  // Update button states
  retakeBtn.disabled = false;
  
  // OCR the captured image
  showStatus('Reading text with OCR...', 'info');
  
  try {
    const result = await Tesseract.recognize(capturedImageData, 'eng', {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          showStatus(`OCR Progress: ${Math.round(m.progress * 100)}%`, 'info');
        }
      }
    });
    
    const extractedText = result.data.text.trim();
    
    if (!extractedText) {
      showStatus('No text detected. Try retaking the photo with better lighting/angle', 'warning');
      captureBtn.disabled = false;
      isProcessing = false;
      return;
    }
    
    console.log('Extracted text:', extractedText);
    
    // Send to AI (fromPhoto: so API doesn't require A/B/C/D if OCR only got the question)
    showStatus('Asking AI for the answer...', 'info');
    
    const answer = await getAIAnswer(extractedText, { fromPhoto: true });
    
    // Display result
    displayResult(extractedText, answer);
    showStatus('Answer received!', 'success');
    
  } catch (error) {
    showStatus('Error: ' + error.message, 'error');
    console.error('Processing error:', error);
  }
  
  captureBtn.disabled = false;
  isProcessing = false;
});

// Retake photo
retakeBtn.addEventListener('click', () => {
  // Show video feed again
  video.style.display = 'block';
  capturedPhoto.style.display = 'none';
  capturedImageData = null;
  
  // Update button states
  captureBtn.disabled = false;
  retakeBtn.disabled = true;
  
  resultDiv.innerHTML = '';
  showStatus('Ready to capture new photo', 'info');
});

// Stop camera
stopBtn.addEventListener('click', () => {
  if (stream) {
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    overlay.style.display = 'block';
    overlay.textContent = 'Camera stopped';
    
    // Reset UI
    video.style.display = 'block';
    capturedPhoto.style.display = 'none';
    capturedImageData = null;
    
    startBtn.disabled = false;
    captureBtn.disabled = true;
    retakeBtn.disabled = true;
    stopBtn.disabled = true;
    
    showStatus('Camera stopped', 'info');
  }
});

// Get AI answer
async function getAIAnswer(questionText, options = {}) {
  const { fromPhoto } = options;
  try {
    let prompt = '';
    
    if (lectureNotesText) {
      // Check if lecture notes are too long
      const maxChunkSize = 12000; // Leave room for question and prompt
      
      if (lectureNotesText.length > maxChunkSize) {
        // Split into chunks and query each
        showStatus('Lecture notes are long, analyzing in chunks...', 'info');
        return await getAnswerFromChunks(questionText, lectureNotesText, maxChunkSize);
      }
      
      // Include lecture notes for context (if small enough)
      prompt = `You have access to the student's lecture notes. Use them to answer the Kahoot question accurately.

LECTURE NOTES:
${lectureNotesText}

KAHOOT QUESTION (from screen):
${questionText}

Answer in ONE SHORT LINE: Just the letter/number and answer. Example: "B - Paris" or "2 - Photosynthesis"`;
    } else {
      // No lecture notes
      prompt = `Read this Kahoot question and answer in ONE SHORT LINE ONLY.

${questionText}

Format: Just the answer choice letter/number and answer text. Example: "B - Paris" or "2 - Photosynthesis". Nothing else.`;
    }
    
    const response = await fetch('/api/answer', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        questionText,
        lectureNotesText: lectureNotesText || null,
        fromPhoto: fromPhoto || false
      })
    });
    
    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'API request failed');
    }
    
    const data = await response.json();
    return data.answer;
    
  } catch (error) {
    // Fallback: simple pattern matching
    console.error('AI API error:', error);
    return analyzeQuestionLocally(questionText);
  }
}

// Handle large lecture notes by chunking
async function getAnswerFromChunks(questionText, fullText, chunkSize) {
  const chunks = [];
  
  // Split text into chunks
  for (let i = 0; i < fullText.length; i += chunkSize) {
    chunks.push(fullText.substring(i, i + chunkSize));
  }
  
  showStatus(`Analyzing ${chunks.length} chunks of lecture notes...`, 'info');
  
  const answers = [];
  
  // Query each chunk
  for (let i = 0; i < chunks.length; i++) {
    showStatus(`Checking chunk ${i + 1}/${chunks.length}...`, 'info');
    
    try {
      const response = await fetch('/api/answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          questionText,
          lectureNotesText: chunks[i],
          isChunked: true,
          chunkIndex: i,
          totalChunks: chunks.length
        })
      });
      
      if (!response.ok) {
        throw new Error(`Chunk ${i + 1} failed`);
      }
      
      const data = await response.json();
      const answer = data.answer.trim();
      
      if (answer && !answer.includes('NOT IN THIS SECTION')) {
        answers.push(answer);
      }
    } catch (error) {
      console.error(`Error in chunk ${i + 1}:`, error);
    }
  }
  
  // Return the first good answer or a summary
  if (answers.length > 0) {
    return answers[0]; // Use first confident answer
  } else {
    return "No relevant information found in lecture notes. Try general knowledge.";
  }
}

// Local fallback analysis
function analyzeQuestionLocally(text) {
  const lines = text.split('\n').filter(l => l.trim());
  
  // Try to identify question and options
  const questionPattern = /\?/;
  const question = lines.find(l => questionPattern.test(l)) || lines[0];
  
  return `Question detected: "${question}"\n\nNote: AI API unavailable. Please review the options manually.`;
}

// Display result
function displayResult(extractedText, answer) {
  resultDiv.innerHTML = `
    <div class="result-card">
      <div class="answer-box">
        <div class="answer-label">🎯 AI Answer</div>
        <div class="answer-text">${answer}</div>
      </div>
      
      <details style="margin-top: 15px;">
        <summary style="cursor: pointer; color: var(--text-dim); font-size: 0.9rem;">
          View extracted text
        </summary>
        <div class="extracted-text">${extractedText}</div>
      </details>
    </div>
  `;
}

// Show status
function showStatus(message, type = 'info') {
  const icon = type === 'success' ? '✓' :
               type === 'error' ? '✗' :
               type === 'warning' ? '⚠' : 'ℹ';
  
  const pulse = type !== 'success' && type !== 'error' 
    ? '<div class="pulse"></div>' 
    : '';
  
  statusDiv.innerHTML = `
    <div class="status ${type}">
      ${pulse}
      <span>${icon} ${message}</span>
    </div>
  `;
}

