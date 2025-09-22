import pdfParse from 'pdf-parse';
import fs from 'fs';

export async function extractCandidateNameFromPDF(filePath: string): Promise<string | null> {
  console.log('PDF fallback extraction called for:', filePath);
  
  try {
    // Read the PDF file
    const pdfBuffer = fs.readFileSync(filePath);
    
    // Parse the PDF to extract text
    const pdfData = await pdfParse(pdfBuffer);
    const text = pdfData.text;
    
    if (!text || text.trim().length === 0) {
      console.log('No text found in PDF');
      return null;
    }
    
    // Extract name using simple patterns
    const extractedName = extractNameFromText(text);
    
    if (extractedName) {
      console.log(`Successfully extracted name from PDF: ${extractedName}`);
      return extractedName;
    }
    
    console.log('No name pattern found in PDF content');
    return null;
    
  } catch (error) {
    console.error('Error extracting text from PDF:', error);
    return null;
  }
}

function extractNameFromText(text: string): string | null {
  // Split text into lines and look in the first few lines for candidate name
  const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
  
  // Check first 10 lines for name patterns
  for (let i = 0; i < Math.min(10, lines.length); i++) {
    const line = lines[i];
    
    // Skip lines that are too long (likely not names)
    if (line.length > 100) continue;
    
    // Pattern 1: Look for "Name:" or similar labels
    const namePatterns = [
      /(?:name|candidate|applicant)[:\s]+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/i,
      /^([A-Z][a-z]+\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)$/,
      /^([A-Z]+\s+[A-Z]+(?:\s+[A-Z]+)?)$/
    ];
    
    for (const pattern of namePatterns) {
      const match = line.match(pattern);
      if (match && match[1]) {
        const candidateName = match[1].trim();
        
        // Validate the extracted name
        if (isValidName(candidateName)) {
          return candidateName;
        }
      }
    }
    
    // Pattern 2: Lines that look like names (2-4 capitalized words)
    const words = line.split(/\s+/);
    if (words.length >= 2 && words.length <= 4) {
      const potentialName = words.join(' ');
      
      // Check if all words start with capital letters and contain only letters
      const allWordsValid = words.every(word => 
        /^[A-Z][a-z]+$/.test(word) && word.length >= 2
      );
      
      if (allWordsValid && isValidName(potentialName)) {
        return potentialName;
      }
    }
  }
  
  return null;
}

function isValidName(name: string): boolean {
  // Basic validation for names
  const words = name.split(/\s+/);
  
  // Must have 2-4 words
  if (words.length < 2 || words.length > 4) return false;
  
  // Each word should be 2-20 characters
  if (words.some(word => word.length < 2 || word.length > 20)) return false;
  
  // Should not contain numbers or special characters
  if (!/^[A-Za-z\s]+$/.test(name)) return false;
  
  // Should not be common non-name words
  const commonWords = ['RESUME', 'CV', 'CURRICULUM', 'VITAE', 'PROFILE', 'CONTACT', 'EMAIL', 'PHONE', 'ADDRESS', 'EDUCATION', 'EXPERIENCE', 'SKILLS', 'OBJECTIVE'];
  if (words.some(word => commonWords.includes(word.toUpperCase()))) return false;
  
  return true;
}
