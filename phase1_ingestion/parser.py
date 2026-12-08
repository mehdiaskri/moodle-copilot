"""
Parser module for Moodle Copilot (Phase 1: Hybrid Ingestion Engine).

Uses PyMuPDF (fitz) to parse downloaded PDF documents, extracting clean
text page by page along with structural metadata.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict

import fitz  # PyMuPDF

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)


def extract_pdf_content(pdf_path: Path) -> Dict[str, Any]:
    """
    Extract structured text and page-level metadata from a PDF file using PyMuPDF.

    Args:
        pdf_path: Path to the target PDF file.

    Returns:
        A dictionary containing:
            - 'file_name': Name of the PDF file (str).
            - 'page_count': Total number of pages in the document (int).
            - 'char_count': Total character count across all extracted text (int).
            - 'raw_text': Combined text with page markers (str).

    Raises:
        FileNotFoundError: If the PDF file does not exist.
        RuntimeError: If PyMuPDF encounters an error parsing the document.
    """
    target_path = Path(pdf_path)
    if not target_path.exists():
        raise FileNotFoundError(f"PDF file not found: '{target_path.resolve()}'")

    logger.info(f"Opening PDF document for parsing: {target_path.name}")
    try:
        doc = fitz.open(target_path)
    except Exception as exc:
        logger.error(f"Failed to open PDF '{target_path}': {exc}", exc_info=True)
        raise RuntimeError(f"Could not open or parse PDF document: {exc}") from exc

    try:
        page_chunks: list[str] = []
        total_pages = len(doc)

        for page_index in range(total_pages):
            page_num = page_index + 1
            page = doc.load_page(page_index)
            text = page.get_text("text").strip()

            page_header = f"--- Page {page_num} ---"
            page_chunk = f"{page_header}\n{text}" if text else f"{page_header}\n[Empty / Non-text Page]"
            page_chunks.append(page_chunk)

        full_raw_text = "\n\n".join(page_chunks)
        char_count = len(full_raw_text)

        result: Dict[str, Any] = {
            "file_name": target_path.name,
            "page_count": total_pages,
            "char_count": char_count,
            "raw_text": full_raw_text,
        }

        logger.info(
            f"Successfully parsed '{target_path.name}': "
            f"{total_pages} page(s), {char_count} characters extracted."
        )
        return result

    except Exception as exc:
        logger.error(f"Error extracting content from '{target_path.name}': {exc}", exc_info=True)
        raise RuntimeError(f"Failed to extract text from PDF: {exc}") from exc
    finally:
        doc.close()


if __name__ == "__main__":
    import json
    import sys

    if len(sys.argv) < 2:
        print("Usage: python parser.py <PATH_TO_PDF>")
        sys.exit(1)

    pdf_file = Path(sys.argv[1])
    parsed_data = extract_pdf_content(pdf_file)

    sample = parsed_data["raw_text"][:350]
    print(f"\nExtracted Document: {parsed_data['file_name']}")
    print(f"Total Pages: {parsed_data['page_count']}")
    print(f"Total Characters: {parsed_data['char_count']}")
    print(f"\n--- 350-Character Sample ---\n{sample}...\n")
