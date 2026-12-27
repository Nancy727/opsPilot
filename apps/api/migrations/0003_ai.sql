-- Meaning of each section and past failure, as 384 or 768 signed bytes in base64. The model name marks which vectors can be compared.
ALTER TABLE chunks ADD COLUMN vec TEXT;
ALTER TABLE chunks ADD COLUMN vec_model TEXT;
ALTER TABLE memories ADD COLUMN vec TEXT;
ALTER TABLE memories ADD COLUMN vec_model TEXT;
