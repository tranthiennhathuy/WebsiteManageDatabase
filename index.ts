// src/index.ts
import express, { Request, Response } from 'express';
import cors from 'cors';
import { Pool } from 'pg';

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({
    user: 'postgres',      // <-- chỉnh lại
    host: 'localhost',
    database: 'postgres',      // <-- chỉnh lại
    password: '170907',      // <-- chỉnh lại
    port: 5433,
});

// Helpers
async function tableExists(table: string): Promise<boolean> {
    const q = await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = $1`,
        [table]
    );
    return (q.rowCount ?? 0) > 0; // ✅ tránh TS báo null
}


async function getTableColumns(table: string): Promise<string[]> {
    const q = await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
        [table]
    );
    return q.rows.map(r => r.column_name);
}

// Routes

// GET /tables
app.get('/tables', async (req: Request, res: Response) => {
    try {
        const result = await pool.query<{ table_name: string }>(
            `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name;`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Lỗi /tables', err);
        res.status(500).send('Lỗi lấy danh sách bảng');
    }
});

// GET /table/:table  (trả toàn bộ dữ liệu bảng)
app.get('/table/:table', async (req: Request, res: Response) => {
    const table = req.params.table;
    try {
        if (!await tableExists(table)) return res.status(404).send('Table không tồn tại');
        const result = await pool.query<Record<string, any>>(`SELECT * FROM "${table}" LIMIT 100;`);
        res.json(result.rows);
    } catch (err) {
        console.error('Lỗi /table/:table', err);
        res.status(500).send('Lỗi lấy dữ liệu bảng');
    }
});

// POST /insert/:table  (thêm bản ghi)
app.post('/insert/:table', async (req: Request, res: Response) => {
    const table = req.params.table;
    const data = req.body || {};
    try {
        if (!await tableExists(table)) return res.status(404).send('Table không tồn tại');

        const allowedCols = await getTableColumns(table);
        const cols = Object.keys(data).filter(c => allowedCols.includes(c));
        if (cols.length === 0) return res.status(400).send('Không có cột hợp lệ để chèn');

        const values = cols.map(c => data[c]);
        const colNamesQuoted = cols.map(c => `"${c}"`).join(', ');
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');

        const query = `INSERT INTO "${table}" (${colNamesQuoted}) VALUES (${placeholders}) RETURNING *;`;
        const result = await pool.query<Record<string, any>>(query, values);
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Lỗi /insert/:table', err);
        res.status(500).send('Lỗi thêm dữ liệu');
    }
});

// PUT /update/:table
// body: { old: {...}, new: {...} }
app.put('/update/:table', async (req: Request, res: Response) => {
    const table = req.params.table;
    const { old: oldRow, new: newRow } = req.body || {};
    try {
        if (!await tableExists(table)) return res.status(404).send('Table không tồn tại');
        if (!oldRow || !newRow) return res.status(400).send('Cần gửi { old: {...}, new: {...} }');

        const allowedCols = await getTableColumns(table);

        const setCols = Object.keys(newRow).filter(c => allowedCols.includes(c));
        const whereCols = Object.keys(oldRow).filter(c => allowedCols.includes(c));

        if (setCols.length === 0) return res.status(400).send('Không có cột hợp lệ để cập nhật');
        if (whereCols.length === 0) return res.status(400).send('Không có điều kiện WHERE hợp lệ (old)');

        // build SET
        const setParts = setCols.map((c, i) => `"${c}" = $${i + 1}`);
        const setValues = setCols.map(c => newRow[c]);

        // build WHERE (placeholders continue)
        const whereParts = whereCols.map((c, i) => `"${c}" = $${setCols.length + i + 1}`);
        const whereValues = whereCols.map(c => oldRow[c]);

        const query = `UPDATE "${table}" SET ${setParts.join(', ')} WHERE ${whereParts.join(' AND ')} RETURNING *;`;
        const result = await pool.query<Record<string, any>>(query, [...setValues, ...whereValues]);

        if (result.rowCount === 0) return res.status(404).send('Không tìm thấy dòng để cập nhật');
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Lỗi /update/:table', err);
        res.status(500).send('Lỗi cập nhật dữ liệu');
    }
});

// DELETE /delete/:table  (body: row object để làm WHERE)
app.delete('/delete/:table', async (req: Request, res: Response) => {
    const table = req.params.table;
    const row = req.body || {};
    try {
        if (!await tableExists(table)) return res.status(404).send('Table không tồn tại');

        const allowedCols = await getTableColumns(table);
        const whereCols = Object.keys(row).filter(c => allowedCols.includes(c));
        if (whereCols.length === 0) return res.status(400).send('Không có điều kiện xoá hợp lệ');

        const whereParts = whereCols.map((c, i) => `"${c}" = $${i + 1}`);
        const whereValues = whereCols.map(c => row[c]);

        // ✅ Nếu bảng là customers, xoá trước các orders có foreign key
        if (table === 'customers' && row.customerid) {
            await pool.query('DELETE FROM orders WHERE customerid = $1', [row.customerid]);
        }

        const query = `DELETE FROM "${table}" WHERE ${whereParts.join(' AND ')} RETURNING *;`;
        const result = await pool.query<Record<string, any>>(query, whereValues);

        if ((result.rowCount ?? 0) === 0) return res.status(404).send('Không tìm thấy dòng để xoá');
        res.json({ deleted: result.rows }); // trả về mảng các dòng đã xoá
    } catch (err) {
        console.error('Lỗi /delete/:table', err);
        res.status(500).send('Lỗi xoá dữ liệu');
    }
});


app.listen(5500, () => {
    console.log('Server chạy ở http://localhost:5500');
});
