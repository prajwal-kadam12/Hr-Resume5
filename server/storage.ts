import { type Resume, type InsertResume, resumes } from "@shared/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, desc, or, ilike } from "drizzle-orm";
import pool from "./db";

const db = drizzle(pool);

export interface IStorage {
  getResume(id: string): Promise<Resume | undefined>;
  getAllResumes(): Promise<Resume[]>;
  createResume(resume: InsertResume): Promise<Resume>;
  deleteResume(id: string): Promise<void>;
  searchResumes(query: string): Promise<Resume[]>;
}

export class PostgresStorage implements IStorage {
  async getResume(id: string): Promise<Resume | undefined> {
    const result = await db
      .select()
      .from(resumes)
      .where(eq(resumes.id, id))
      .limit(1);
    return result[0];
  }

  async getAllResumes(): Promise<Resume[]> {
    const result = await db
      .select()
      .from(resumes)
      .orderBy(desc(resumes.uploadedAt));
    return result;
  }

  async createResume(insertResume: InsertResume): Promise<Resume> {
    const result = await db
      .insert(resumes)
      .values(insertResume)
      .returning();
    return result[0];
  }

  async deleteResume(id: string): Promise<void> {
    await db
      .delete(resumes)
      .where(eq(resumes.id, id));
  }

  async searchResumes(query: string): Promise<Resume[]> {
    const result = await db
      .select()
      .from(resumes)
      .where(
        or(
          ilike(resumes.originalName, `%${query}%`),
          ilike(resumes.candidateName, `%${query}%`),
          ilike(resumes.position, `%${query}%`)
        )
      )
      .orderBy(desc(resumes.uploadedAt));
    return result;
  }
}

export const storage = new PostgresStorage();
