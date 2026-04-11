import imaplib
import email
from email.header import decode_header
import bs4
import re
import os
import logging

log = logging.getLogger("third-eye-engine.gmail")

def clean_html(html_text: str) -> str:
    """Strips HTML tags and converts to clean text suitable for vector DB."""
    if not html_text:
        return ""
    soup = bs4.BeautifulSoup(html_text, 'html.parser')
    text = soup.get_text(separator='\n')
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()

def fetch_recent_emails(limit: int = 15) -> list[dict]:
    """
    Connects to IMAP using environment credentials,
    fetches the <limit> most recent emails from INBOX, and parses them.
    Returns: list of dicts with 'id', 'subject', 'sender', 'date', 'body'.
    """
    user = os.getenv("GMAIL_USER")
    password = os.getenv("GMAIL_APP_PASSWORD")

    if not user or not password:
        log.warning("GMAIL_USER or GMAIL_APP_PASSWORD not set. Skipping Gmail sync.")
        return []

    try:
        mail = imaplib.IMAP4_SSL('imap.gmail.com')
        mail.login(user, password)
        status, _ = mail.select('"[Gmail]/All Mail"')
        if status != 'OK':
            mail.select('inbox')

        status, response = mail.search(None, 'ALL')
        if status != 'OK':
            log.error("Failed to search emails")
            return []

        email_ids = response[0].split()
        if not email_ids:
            return []

        # Get latest 'limit' emails
        latest_ids = email_ids[-limit:]
        
        results = []
        for e_id in latest_ids:
            status, msg_data = mail.fetch(e_id, '(RFC822)')
            if status != 'OK':
                continue
                
            for response_part in msg_data:
                if isinstance(response_part, tuple):
                    msg = email.message_from_bytes(response_part[1])
                    
                    # Parse parts
                    subject, encoding = decode_header(msg.get('Subject', 'No Subject'))[0]
                    if isinstance(subject, bytes):
                        subject = subject.decode(encoding if encoding else 'utf-8', errors='ignore')
                        
                    sender = msg.get('From', 'Unknown Sender')
                    date = msg.get('Date', 'Unknown Date')
                    message_id = msg.get('Message-ID', '').strip('<>')
                    if not message_id:
                        message_id = f"gmail-{e_id.decode('utf-8')}"
                    message_id += "_v5"
                    
                    body_text = ""
                    attachments = []
                    if msg.is_multipart():
                        for part in msg.walk():
                            content_type = part.get_content_type()
                            content_disposition = str(part.get("Content-Disposition"))
                            filename = part.get_filename()
                            
                            try:
                                payload = part.get_payload(decode=True)
                                if not payload: continue
                                
                                if not filename: # inline text
                                    charset = part.get_content_charset() or 'utf-8'
                                    text = payload.decode(charset, errors='ignore')
                                    
                                    if content_type == "text/plain":
                                        body_text += text + "\n"
                                    elif content_type == "text/html":
                                        if not body_text:
                                            body_text += clean_html(text) + "\n"
                                else:
                                    attachments.append({"filename": filename, "bytes": payload})
                            except Exception as e:
                                pass
                    else:
                        try:
                            payload = msg.get_payload(decode=True)
                            if payload:
                                charset = msg.get_content_charset() or 'utf-8'
                                text = payload.decode(charset, errors='ignore')
                                if msg.get_content_type() == 'text/html':
                                    body_text = clean_html(text)
                                else:
                                    body_text = text
                        except Exception as e:
                            pass

                    results.append({
                        "id": message_id,
                        "subject": subject,
                        "sender": sender,
                        "date": date,
                        "body": body_text.strip(),
                        "attachments": attachments
                    })

        mail.logout()
        return results

    except Exception as e:
        log.error(f"Gmail sync failed: {str(e)}")
        return []
