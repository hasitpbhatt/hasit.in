export type Story = { id: string; title: string; star: any };
export async function getStories(userId: string): Promise<Story[]> { return [] }
export async function saveStory(userId: string, story: Story) {}
