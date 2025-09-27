// src/db.ts
import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL
});

// Hàm query tiện dụng
export const query = (text: string, params?: any[]) => pool.query(text, params);

// Nếu muốn truy cập trực tiếp Pool:
export { pool };
