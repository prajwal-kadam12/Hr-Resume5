import type { Express, Request } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertResumeSchema } from "@shared/schema";
import multer, { type MulterError } from "multer";
import path from "path";
import fs from "fs";
import { z } from "zod";

// Extend Express Request to include file property
interface MulterRequest extends Request {
  file?: Express.Multer.File;
}

// Configure multer for file uploads
const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Python name extraction service configuration
const EXTRACTOR_URL = process.env.EXTRACTOR_URL || 'http://127.0.0.1:7001';

/**
 * Extract name from file using Python ML service
 */
async function extractNameFromFile(filePath: string): Promise<string | null> {
  try {
    // Use native Node.js modules instead of undici for better compatibility
    const fs = await import('fs');
    const form = new FormData();
    
    // Create a file blob from the file path
    const fileBuffer = fs.readFileSync(filePath);
    const fileName = filePath.split('/').pop() || 'resume.pdf';
    const blob = new Blob([fileBuffer], { type: 'application/pdf' });
    
    form.append('file', blob, fileName);
    
    const response = await fetch(`${EXTRACTOR_URL}/extract`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(5000), // 5 second timeout
    });
    
    if (!response.ok) {
      throw new Error(`Python service responded with ${response.status}`);
    }
    
    const result = await response.json();
    return result.name || null;
  } catch (error) {
    console.error('Python name extraction service error:', error);
    throw error;
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req: Request, file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => {
      cb(null, uploadDir);
    },
    filename: (req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
      cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
  }),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
    const allowedTypes = ['.pdf', '.doc', '.docx'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF, DOC, and DOCX files are allowed'));
    }
  }
});

export async function registerRoutes(app: Express): Promise<Server> {
  // Get all resumes
  app.get("/api/resumes", async (req, res) => {
    try {
      const resumes = await storage.getAllResumes();
      res.json(resumes);
    } catch (error) {
      console.error("Error fetching resumes:", error);
      res.status(500).json({ message: "Failed to fetch resumes" });
    }
  });

  // Get specific resume
  app.get("/api/resumes/:id", async (req, res) => {
    try {
      const resume = await storage.getResume(req.params.id);
      if (!resume) {
        return res.status(404).json({ message: "Resume not found" });
      }
      res.json(resume);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch resume" });
    }
  });

  // Upload resume
  app.post("/api/resumes/upload", upload.single('resume'), async (req: MulterRequest, res) => {
    try {
      console.log('Upload route called');
      if (!req.file) {
        console.error('No file uploaded');
        return res.status(400).json({ message: "No file uploaded" });
      }

      let candidateName = req.body.candidateName || null;
      
      // Try ML-based name extraction for PDF and DOCX files
      if (req.file.mimetype === 'application/pdf' || req.file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
        try {
          const extractedName = await extractNameFromFile(req.file.path);
          if (extractedName) candidateName = extractedName;
        } catch (err) {
          console.error('Error extracting name using ML service:', err);
        }
        
        // Always try fallbacks if we don't have a name yet
        if (!candidateName && req.file.mimetype === 'application/pdf') {
          try {
            const { extractCandidateNameFromPDF } = await import('./extractName');
            const fallbackName = await extractCandidateNameFromPDF(req.file.path);
            if (fallbackName) candidateName = fallbackName;
          } catch (fallbackErr) {
            console.error('Fallback PDF name extraction failed:', fallbackErr);
          }
        }
      }
      
      // Universal filename-based extraction fallback
      if (!candidateName && req.file.originalname) {
        try {
          const baseName = path.basename(req.file.originalname, path.extname(req.file.originalname));
          // Clean up filename to look more like a name
          const cleanName = baseName
            .replace(/[_-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/\b\w/g, l => l.toUpperCase());
          
          // Check if it looks like a name (2+ words, reasonable length)
          if (cleanName.split(' ').length >= 2 && cleanName.length <= 50) {
            // Remove common resume-related words and extract the actual name
            const wordsToRemove = ['RESUME', 'CV', 'CURRICULUM', 'VITAE', 'UPDATED', 'LATEST', 'FINAL', 'NEW'];
            let nameWords = cleanName.split(' ').filter(word => 
              !wordsToRemove.includes(word.toUpperCase()) && 
              word.length > 1
            );
            
            // If we have at least 2 words left that look like a name, use them
            if (nameWords.length >= 2) {
              candidateName = nameWords.join(' ');
              console.log(`Extracted name from filename: ${candidateName}`);
            }
          }
        } catch (fallbackErr) {
          console.error('Filename-based name extraction failed:', fallbackErr);
        }
      }
      const resumeData = {
        fileName: req.file.filename,
        originalName: req.file.originalname,
        fileSize: req.file.size,
        fileType: req.file.mimetype,
        candidateName,
        position: req.body.position || null,
        filePath: req.file.path,
      };
      console.log('Resume data:', resumeData);

      let validatedData;
      try {
        validatedData = insertResumeSchema.parse(resumeData);
      } catch (zodError) {
        console.error('Zod validation error:', zodError);
        const zErr = zodError instanceof z.ZodError ? zodError : undefined;
        return res.status(400).json({ message: "Invalid resume data", errors: zErr ? zErr.errors : zodError });
      }

      let resume;
      try {
        resume = await storage.createResume(validatedData);
        console.log('Resume inserted:', resume);
      } catch (dbError) {
        console.error('DB Insert Error:', dbError);
        return res.status(500).json({ message: "Database insert failed", error: dbError instanceof Error ? dbError.message : String(dbError) });
      }
      res.status(201).json(resume);
    } catch (error) {
      console.error('General upload error:', error);
      res.status(500).json({ message: "Failed to upload resume", error: error instanceof Error ? error.message : String(error) });
    }
  });

  // Delete resume
  app.delete("/api/resumes/:id", async (req, res) => {
    try {
      const resume = await storage.getResume(req.params.id);
      if (!resume) {
        return res.status(404).json({ message: "Resume not found" });
      }

      // Delete file from filesystem
      if (fs.existsSync(resume.filePath)) {
        fs.unlinkSync(resume.filePath);
      }

      await storage.deleteResume(req.params.id);
      res.json({ message: "Resume deleted successfully" });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete resume" });
    }
  });

  // Search resumes
  app.get("/api/resumes/search/:query", async (req, res) => {
    try {
      const resumes = await storage.searchResumes(req.params.query);
      res.json(resumes);
    } catch (error) {
      res.status(500).json({ message: "Failed to search resumes" });
    }
  });

  // Serve uploaded files - Fixed security vulnerability
  app.get("/api/files/:filename", (req, res) => {
    const filename = req.params.filename;
    
    // Security: Prevent path traversal attacks
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return res.status(400).json({ message: "Invalid filename" });
    }
    
    const filePath = path.join(uploadDir, filename);
    
    // Check if file exists
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: "File not found" });
    }
    
    // Set appropriate headers for different file types
    const ext = path.extname(filename).toLowerCase();
    if (ext === '.pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="' + filename + '"');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Cache-Control', 'public, max-age=3600'); // Cache for 1 hour for better performance
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET');
      res.setHeader('Access-Control-Allow-Headers', 'Range');
    } else if (ext === '.doc') {
      res.setHeader('Content-Type', 'application/msword');
    } else if (ext === '.docx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }
    
    // Use res.sendFile with root option for security
    res.sendFile(filename, { root: uploadDir }, (err) => {
      if (err) {
        res.status(404).json({ message: "File not found" });
      }
    });
  });

  const httpServer = createServer(app);
  return httpServer;
}
