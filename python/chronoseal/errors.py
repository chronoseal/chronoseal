class ChronosealError(Exception):
    """Every failure the client raises. `code` matches the TypeScript SDK's codes."""

    def __init__(self, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}

    def __repr__(self) -> str:
        return f"ChronosealError({self.code!r}, {self.message!r})"


def invalid(message: str, details: dict | None = None) -> ChronosealError:
    return ChronosealError("INVALID_INPUT", message, details)
