import messages from '../../messages/ar.json';

export default function PlaceholderPage() {
  return (
    <main className="p-6">
      <h1 className="text-2xl font-semibold">{messages.placeholder.title}</h1>
      <p>{messages.placeholder.description}</p>
    </main>
  );
}
