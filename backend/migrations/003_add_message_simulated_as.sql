-- Mensajes creados con comandos de chat (/test, /testadmin): identidad simulada con la
-- que se muestran ('user' | 'admin'). NULL para mensajes normales.
ALTER TABLE messages ADD COLUMN simulated_as TEXT DEFAULT NULL;
