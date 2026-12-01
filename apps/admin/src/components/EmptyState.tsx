export function EmptyState({ message }: { message: string }) {
  return (
    <p role="status" data-testid="empty-state">
      {message}
    </p>
  );
}
